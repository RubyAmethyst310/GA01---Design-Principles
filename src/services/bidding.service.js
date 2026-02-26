import db from '../utils/db.js';
import * as reviewModel from '../models/review.model.js';
import * as systemSettingModel from '../models/systemSetting.model.js';
import * as userModel from '../models/user.model.js';
import { sendMail } from '../utils/mailer.js';

/**
 * Service layer for bidding operations
 * Encapsulates all bidding business logic
 */

/**
 * Place a bid on a product
 */
export async function placeBid(productId, userId, bidAmount, requestContext = {}) {
  return db.transaction(async (trx) => {
    // 1. Validate and lock product
    const product = await validateAndLockProduct(trx, productId, userId);
    
    const previousHighestBidderId = product.highest_bidder_id;
    const previousPrice = parseFloat(product.current_price || product.starting_price);

    // 2. Check bidder eligibility
    await checkBidderEligibility(trx, productId, userId, product);

    // 3. Validate bid amount
    const currentPrice = parseFloat(product.current_price || product.starting_price);
    const minIncrement = parseFloat(product.step_price);
    
    if (bidAmount <= currentPrice) {
      throw new Error(`Bid must be higher than current price (${currentPrice.toLocaleString()} VND)`);
    }
    if (bidAmount < currentPrice + minIncrement) {
      throw new Error(`Bid must be at least ${minIncrement.toLocaleString()} VND higher than current price`);
    }

    // 4. Check and apply auto-extend
    const extendedEndTime = await checkAutoExtend(product);

    // 5. Calculate automatic bidding result
    const biddingResult = calculateAutoBidding(product, userId, bidAmount, minIncrement);

    // 6. Update product and bidding data
    await updateBidData(trx, productId, userId, bidAmount, biddingResult, extendedEndTime);

    // Build result
    const result = {
      newCurrentPrice: biddingResult.newCurrentPrice,
      newHighestBidderId: biddingResult.newHighestBidderId,
      userId,
      bidAmount,
      productSold: biddingResult.buyNowTriggered,
      autoExtended: !!extendedEndTime,
      newEndTime: extendedEndTime,
      productName: product.name,
      sellerId: product.seller_id,
      previousHighestBidderId,
      previousPrice,
      priceChanged: previousPrice !== biddingResult.newCurrentPrice
    };

    // 7. Send email notifications (fire and forget)
    if (requestContext.protocol && requestContext.host) {
      sendBidNotifications(result, productId, requestContext).catch(err => {
        console.error('Failed to send bid notification emails:', err);
      });
    }

    return result;
  });
}

/**
 * Validate and lock product for bidding
 */
async function validateAndLockProduct(trx, productId, userId) {
  const product = await trx('products')
    .where('id', productId)
    .forUpdate()
    .first();
  
  if (!product) {
    throw new Error('Product not found');
  }
  if (product.is_sold === true) {
    throw new Error('This product has already been sold');
  }
  if (product.seller_id === userId) {
    throw new Error('You cannot bid on your own product');
  }
  
  const now = new Date();
  const endDate = new Date(product.end_at);
  if (now > endDate) {
    throw new Error('Auction has ended');
  }
  
  return product;
}

/**
 * Check if bidder is eligible to bid
 */
async function checkBidderEligibility(trx, productId, userId, product) {
  // Check if bidder has been rejected
  const isRejected = await trx('rejected_bidders')
    .where('product_id', productId)
    .where('bidder_id', userId)
    .first();
  
  if (isRejected) {
    throw new Error('You have been rejected from bidding on this product by the seller');
  }

  // Check rating point
  const ratingPoint = await reviewModel.calculateRatingPoint(userId);
  const userReviews = await reviewModel.getReviewsByUserId(userId);
  const hasReviews = userReviews.length > 0;
  
  if (!hasReviews) {
    if (!product.allow_unrated_bidder) {
      throw new Error('This seller does not allow unrated bidders to bid on this product.');
    }
  } else if (ratingPoint.rating_point <= 0) {
    throw new Error('You are not eligible to place bids due to your rating.');
  } else if (ratingPoint.rating_point <= 0.8) {
    throw new Error('Your rating point is not greater than 80%. You cannot place bids.');
  }
}

/**
 * Check and apply auto-extend if needed
 */
async function checkAutoExtend(product) {
  if (!product.auto_extend) {
    return null;
  }

  const settings = await systemSettingModel.getSettings();
  const triggerMinutes = settings?.auto_extend_trigger_minutes;
  const extendMinutes = settings?.auto_extend_duration_minutes;
  
  const now = new Date();
  const endTime = new Date(product.end_at);
  const minutesRemaining = (endTime - now) / (1000 * 60);
  
  if (minutesRemaining <= triggerMinutes) {
    const extendedEndTime = new Date(endTime.getTime() + extendMinutes * 60 * 1000);
    product.end_at = extendedEndTime;
    return extendedEndTime;
  }
  
  return null;
}

/**
 * Calculate automatic bidding result
 * Core business logic for auto-bidding
 */
function calculateAutoBidding(product, userId, bidAmount, minIncrement) {
  const buyNowPrice = product.buy_now_price ? parseFloat(product.buy_now_price) : null;
  
  let newCurrentPrice;
  let newHighestBidderId;
  let newHighestMaxPrice;
  let shouldCreateHistory = true;
  let buyNowTriggered = false;
  
  // Special case: Existing bidder already reached buy_now price
  if (buyNowPrice && product.highest_bidder_id && product.highest_max_price && 
      product.highest_bidder_id !== userId) {
    const currentHighestMaxPrice = parseFloat(product.highest_max_price);
    
    if (currentHighestMaxPrice >= buyNowPrice) {
      newCurrentPrice = buyNowPrice;
      newHighestBidderId = product.highest_bidder_id;
      newHighestMaxPrice = currentHighestMaxPrice;
      buyNowTriggered = true;
    }
  }
  
  // Normal auto-bidding logic
  if (!buyNowTriggered) {
    // Case 0: Current highest bidder is increasing their max bid
    if (product.highest_bidder_id === userId) {
      newCurrentPrice = parseFloat(product.current_price || product.starting_price);
      newHighestBidderId = userId;
      newHighestMaxPrice = bidAmount;
      shouldCreateHistory = false;
    }
    // Case 1: First bid
    else if (!product.highest_bidder_id || !product.highest_max_price) {
      newCurrentPrice = product.starting_price;
      newHighestBidderId = userId;
      newHighestMaxPrice = bidAmount;
    }
    // Case 2: Competing with existing bidder
    else {
      const currentHighestMaxPrice = parseFloat(product.highest_max_price);
      const currentHighestBidderId = product.highest_bidder_id;
      
      if (bidAmount < currentHighestMaxPrice) {
        newCurrentPrice = bidAmount;
        newHighestBidderId = currentHighestBidderId;
        newHighestMaxPrice = currentHighestMaxPrice;
      } else if (bidAmount === currentHighestMaxPrice) {
        newCurrentPrice = bidAmount;
        newHighestBidderId = currentHighestBidderId;
        newHighestMaxPrice = currentHighestMaxPrice;
      } else {
        newCurrentPrice = currentHighestMaxPrice + minIncrement;
        newHighestBidderId = userId;
        newHighestMaxPrice = bidAmount;
      }
    }
    
    // Check if buy now price is reached
    if (buyNowPrice && newCurrentPrice >= buyNowPrice) {
      newCurrentPrice = buyNowPrice;
      buyNowTriggered = true;
    }
  }
  
  return {
    newCurrentPrice,
    newHighestBidderId,
    newHighestMaxPrice,
    shouldCreateHistory,
    buyNowTriggered
  };
}

/**
 * Update product and bidding data in database
 */
async function updateBidData(trx, productId, userId, bidAmount, biddingResult, extendedEndTime) {
  const updateData = {
    current_price: biddingResult.newCurrentPrice,
    highest_bidder_id: biddingResult.newHighestBidderId,
    highest_max_price: biddingResult.newHighestMaxPrice
  };
  
  // If buy now price is reached, close auction
  if (biddingResult.buyNowTriggered) {
    updateData.end_at = new Date();
    updateData.closed_at = new Date();
  }
  // If auto-extend was triggered
  else if (extendedEndTime) {
    updateData.end_at = extendedEndTime;
  }
  
  await trx('products').where('id', productId).update(updateData);
  
  // Add bidding history if price changed
  if (biddingResult.shouldCreateHistory) {
    await trx('bidding_history').insert({
      product_id: productId,
      bidder_id: biddingResult.newHighestBidderId,
      current_price: biddingResult.newCurrentPrice
    });
  }
  
  // Update auto_bidding table (upsert)
  await trx.raw(`
    INSERT INTO auto_bidding (product_id, bidder_id, max_price)
    VALUES (?, ?, ?)
    ON CONFLICT (product_id, bidder_id)
    DO UPDATE SET 
      max_price = EXCLUDED.max_price,
      created_at = NOW()
  `, [productId, userId, bidAmount]);
}

/**
 * Send email notifications to all relevant parties
 */
async function sendBidNotifications(result, productId, requestContext) {
  const productUrl = `${requestContext.protocol}://${requestContext.host}/products/detail?id=${productId}`;
  
  // Get user info
  const [seller, currentBidder, previousBidder] = await Promise.all([
    userModel.findById(result.sellerId),
    userModel.findById(result.userId),
    result.previousHighestBidderId && result.previousHighestBidderId !== result.userId
      ? userModel.findById(result.previousHighestBidderId)
      : null
  ]);
  
  const emailPromises = [];
  
  // 1. Email to SELLER
  if (seller && seller.email) {
    emailPromises.push(sendMail({
      to: seller.email,
      subject: `💰 New bid on your product: ${result.productName}`,
      html: buildSellerEmail(result, seller, currentBidder, productUrl)
    }));
  }
  
  // 2. Email to CURRENT BIDDER
  if (currentBidder && currentBidder.email) {
    const isWinning = result.newHighestBidderId === result.userId;
    emailPromises.push(sendMail({
      to: currentBidder.email,
      subject: isWinning ? `✅ You're winning: ${result.productName}` : `📊 Bid placed: ${result.productName}`,
      html: buildCurrentBidderEmail(result, currentBidder, isWinning, productUrl)
    }));
  }
  
  // 3. Email to PREVIOUS BIDDER
  if (previousBidder && previousBidder.email && result.priceChanged) {
    const wasOutbid = result.newHighestBidderId !== result.previousHighestBidderId;
    emailPromises.push(sendMail({
      to: previousBidder.email,
      subject: wasOutbid ? `⚠️ You've been outbid: ${result.productName}` : `📊 Price updated: ${result.productName}`,
      html: buildPreviousBidderEmail(result, previousBidder, wasOutbid, productUrl)
    }));
  }
  
  if (emailPromises.length > 0) {
    await Promise.all(emailPromises);
    console.log(`${emailPromises.length} bid notification email(s) sent for product #${productId}`);
  }
}

// Email template builders
function buildSellerEmail(result, seller, currentBidder, productUrl) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
        <h1 style="color: white; margin: 0;">New Bid Received!</h1>
      </div>
      <div style="background-color: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
        <p>Dear <strong>${seller.fullname}</strong>,</p>
        <p>Great news! Your product has received a new bid:</p>
        <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #72AEC8;">
          <h3 style="margin: 0 0 15px 0; color: #333;">${result.productName}</h3>
          <p style="margin: 5px 0;"><strong>Bidder:</strong> ${currentBidder ? currentBidder.fullname : 'Anonymous'}</p>
          <p style="margin: 5px 0;"><strong>Current Price:</strong></p>
          <p style="font-size: 28px; color: #72AEC8; margin: 5px 0; font-weight: bold;">
            ${new Intl.NumberFormat('en-US').format(result.newCurrentPrice)} VND
          </p>
          ${result.previousPrice !== result.newCurrentPrice ? `
          <p style="margin: 5px 0; color: #666; font-size: 14px;">
            <i>Previous: ${new Intl.NumberFormat('en-US').format(result.previousPrice)} VND</i>
          </p>` : ''}
        </div>
        ${result.productSold ? `
        <div style="background-color: #d4edda; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p style="margin: 0; color: #155724;"><strong>🎉 Buy Now price reached!</strong> Auction has ended.</p>
        </div>` : ''}
        <div style="text-align: center; margin: 30px 0;">
          <a href="${productUrl}" style="display: inline-block; background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
            View Product
          </a>
        </div>
      </div>
      <p style="color: #888; font-size: 12px; text-align: center; margin-top: 20px;">This is an automated message from Online Auction.</p>
    </div>
  `;
}

function buildCurrentBidderEmail(result, currentBidder, isWinning, productUrl) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${isWinning ? '#28a745' : '#ffc107'} 0%, ${isWinning ? '#218838' : '#e0a800'} 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
        <h1 style="color: white; margin: 0;">${isWinning ? "You're Winning!" : "Bid Placed"}</h1>
      </div>
      <div style="background-color: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
        <p>Dear <strong>${currentBidder.fullname}</strong>,</p>
        <p>${isWinning ? 'Congratulations! Your bid has been placed and you are currently the highest bidder!' : 'Your bid has been placed. However, another bidder has a higher maximum bid.'}</p>
        <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid ${isWinning ? '#28a745' : '#ffc107'};">
          <h3 style="margin: 0 0 15px 0; color: #333;">${result.productName}</h3>
          <p style="margin: 5px 0;"><strong>Your Max Bid:</strong> ${new Intl.NumberFormat('en-US').format(result.bidAmount)} VND</p>
          <p style="margin: 5px 0;"><strong>Current Price:</strong></p>
          <p style="font-size: 28px; color: ${isWinning ? '#28a745' : '#ffc107'}; margin: 5px 0; font-weight: bold;">
            ${new Intl.NumberFormat('en-US').format(result.newCurrentPrice)} VND
          </p>
        </div>
        ${result.productSold && isWinning ? `
        <div style="background-color: #d4edda; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p style="margin: 0; color: #155724;"><strong>🎉 Congratulations! You won this product!</strong></p>
          <p style="margin: 10px 0 0 0; color: #155724;">Please proceed to complete your payment.</p>
        </div>` : ''}
        ${!isWinning ? `
        <div style="background-color: #fff3cd; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p style="margin: 0; color: #856404;"><strong>💡 Tip:</strong> Consider increasing your maximum bid to improve your chances of winning.</p>
        </div>` : ''}
        <div style="text-align: center; margin: 30px 0;">
          <a href="${productUrl}" style="display: inline-block; background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
            ${result.productSold && isWinning ? 'Complete Payment' : 'View Auction'}
          </a>
        </div>
      </div>
      <p style="color: #888; font-size: 12px; text-align: center; margin-top: 20px;">This is an automated message from Online Auction.</p>
    </div>
  `;
}

function buildPreviousBidderEmail(result, previousBidder, wasOutbid, productUrl) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${wasOutbid ? '#dc3545' : '#ffc107'} 0%, ${wasOutbid ? '#c82333' : '#e0a800'} 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
        <h1 style="color: white; margin: 0;">${wasOutbid ? "You've Been Outbid!" : "Price Updated"}</h1>
      </div>
      <div style="background-color: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
        <p>Dear <strong>${previousBidder.fullname}</strong>,</p>
        ${wasOutbid ? `<p>Unfortunately, another bidder has placed a higher bid on the product you were winning:</p>` : `<p>Good news! You're still the highest bidder, but the current price has been updated due to a new bid:</p>`}
        <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid ${wasOutbid ? '#dc3545' : '#ffc107'};">
          <h3 style="margin: 0 0 15px 0; color: #333;">${result.productName}</h3>
          ${!wasOutbid ? `<p style="margin: 5px 0; color: #28a745;"><strong>✓ You're still winning!</strong></p>` : ''}
          <p style="margin: 5px 0;"><strong>New Current Price:</strong></p>
          <p style="font-size: 28px; color: ${wasOutbid ? '#dc3545' : '#ffc107'}; margin: 5px 0; font-weight: bold;">
            ${new Intl.NumberFormat('en-US').format(result.newCurrentPrice)} VND
          </p>
          <p style="margin: 10px 0 0 0; color: #666; font-size: 14px;">
            <i>Previous price: ${new Intl.NumberFormat('en-US').format(result.previousPrice)} VND</i>
          </p>
        </div>
        ${wasOutbid ? `
        <div style="background-color: #fff3cd; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p style="margin: 0; color: #856404;"><strong>💡 Don't miss out!</strong> Place a new bid to regain the lead.</p>
        </div>` : `
        <div style="background-color: #d4edda; padding: 15px; border-radius: 5px; margin: 15px 0;">
          <p style="margin: 0; color: #155724;"><strong>💡 Tip:</strong> Your automatic bidding is working! Consider increasing your max bid if you want more protection.</p>
        </div>`}
        <div style="text-align: center; margin: 30px 0;">
          <a href="${productUrl}" style="display: inline-block; background: linear-gradient(135deg, ${wasOutbid ? '#28a745' : '#72AEC8'} 0%, ${wasOutbid ? '#218838' : '#5a9ab8'} 100%); color: white; padding: 15px 40px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">
            ${wasOutbid ? 'Place New Bid' : 'View Auction'}
          </a>
        </div>
      </div>
      <p style="color: #888; font-size: 12px; text-align: center; margin-top: 20px;">This is an automated message from Online Auction.</p>
    </div>
  `;
}
