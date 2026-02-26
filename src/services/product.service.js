/**
 * product.service.js
 * Abstraction layer giữa routes và models.
 * Routes chỉ import từ đây, không import trực tiếp từ models.
 */
import db from "../utils/db.js";
import * as productModel from "../models/product.model.js";
import * as reviewModel from "../models/review.model.js";
import * as userModel from "../models/user.model.js";
import * as watchListModel from "../models/watchlist.model.js";
import * as biddingHistoryModel from "../models/biddingHistory.model.js";
import * as productCommentModel from "../models/productComment.model.js";
import * as categoryModel from "../models/category.model.js";
import * as productDescUpdateModel from "../models/productDescriptionUpdate.model.js";
import * as systemSettingModel from "../models/systemSetting.model.js";
import * as rejectedBidderModel from "../models/rejectedBidder.model.js";
import * as orderModel from "../models/order.model.js";
import * as invoiceModel from "../models/invoice.model.js";
import * as orderChatModel from "../models/orderChat.model.js";

// ─── productModel ─────────────────────────────────────────────────────────────
export const findByCategoryIds = (...args) =>
  productModel.findByCategoryIds(...args);
export const countByCategoryIds = (...args) =>
  productModel.countByCategoryIds(...args);
export const searchPageByKeywords = (...args) =>
  productModel.searchPageByKeywords(...args);
export const countByKeywords = (...args) =>
  productModel.countByKeywords(...args);
export const findByProductId2 = (...args) =>
  productModel.findByProductId2(...args);
export const findByProductId = (...args) =>
  productModel.findByProductId(...args);
export const findRelatedProducts = (...args) =>
  productModel.findRelatedProducts(...args);
export const updateProduct = (...args) => productModel.updateProduct(...args);

// ─── reviewModel ──────────────────────────────────────────────────────────────
export const calculateRatingPoint = (...args) =>
  reviewModel.calculateRatingPoint(...args);
export const getReviewsByUserId = (...args) =>
  reviewModel.getReviewsByUserId(...args);
export const findReviewByReviewerAndProduct = (...args) =>
  reviewModel.findByReviewerAndProduct(...args);
export const updateReviewByReviewerAndProduct = (...args) =>
  reviewModel.updateByReviewerAndProduct(...args);
export const createReview = (...args) => reviewModel.create(...args);
export const getProductReview = (...args) =>
  reviewModel.getProductReview(...args);

// ─── userModel ────────────────────────────────────────────────────────────────
export const findUserById = (...args) => userModel.findById(...args);

// ─── watchListModel ───────────────────────────────────────────────────────────
export const isInWatchlist = (...args) => watchListModel.isInWatchlist(...args);
export const addToWatchlist = (...args) =>
  watchListModel.addToWatchlist(...args);
export const removeFromWatchlist = (...args) =>
  watchListModel.removeFromWatchlist(...args);

// ─── biddingHistoryModel ──────────────────────────────────────────────────────
export const getBiddingHistory = (...args) =>
  biddingHistoryModel.getBiddingHistory(...args);
export const getUniqueBidders = (...args) =>
  biddingHistoryModel.getUniqueBidders(...args);

// ─── productCommentModel ──────────────────────────────────────────────────────
export const createComment = (...args) =>
  productCommentModel.createComment(...args);
export const getCommentsByProductId = (...args) =>
  productCommentModel.getCommentsByProductId(...args);
export const countCommentsByProductId = (...args) =>
  productCommentModel.countCommentsByProductId(...args);
export const getRepliesByCommentIds = (...args) =>
  productCommentModel.getRepliesByCommentIds(...args);
export const getUniqueCommenters = (...args) =>
  productCommentModel.getUniqueCommenters(...args);

// ─── categoryModel ────────────────────────────────────────────────────────────
export const findByCategoryId = (...args) =>
  categoryModel.findByCategoryId(...args);
export const findChildCategoryIds = (...args) =>
  categoryModel.findChildCategoryIds(...args);

// ─── productDescUpdateModel ───────────────────────────────────────────────────
export const getDescriptionUpdates = (...args) =>
  productDescUpdateModel.findByProductId(...args);

// ─── systemSettingModel ───────────────────────────────────────────────────────
export const getSettings = (...args) => systemSettingModel.getSettings(...args);

// ─── rejectedBidderModel ──────────────────────────────────────────────────────
export const getRejectedBidders = (...args) =>
  rejectedBidderModel.getRejectedBidders(...args);
export const unrejectBidder = (...args) =>
  rejectedBidderModel.unrejectBidder(...args);

// ─── orderModel ───────────────────────────────────────────────────────────────
export const findOrderByProductId = (...args) =>
  orderModel.findByProductId(...args);
export const createOrder = (...args) => orderModel.createOrder(...args);
export const findOrderById = (...args) => orderModel.findById(...args);
export const updateOrderShippingInfo = (...args) =>
  orderModel.updateShippingInfo(...args);
export const updateOrderStatus = (...args) => orderModel.updateStatus(...args);

// ─── invoiceModel ─────────────────────────────────────────────────────────────
export const getPaymentInvoice = (...args) =>
  invoiceModel.getPaymentInvoice(...args);
export const getShippingInvoice = (...args) =>
  invoiceModel.getShippingInvoice(...args);
export const createPaymentInvoice = (...args) =>
  invoiceModel.createPaymentInvoice(...args);
export const verifyInvoice = (...args) => invoiceModel.verifyInvoice(...args);
export const createShippingInvoice = (...args) =>
  invoiceModel.createShippingInvoice(...args);

// ─── orderChatModel ───────────────────────────────────────────────────────────
export const getOrderMessages = (...args) =>
  orderChatModel.getMessagesByOrderId(...args);
export const sendOrderMessage = (...args) =>
  orderChatModel.sendMessage(...args);

// ─── Helpers ──────────────────────────────────────────────────────────────────
export async function prepareProductList(products) {
  const now = new Date();
  if (!products) return [];
  const settings = await systemSettingModel.getSettings();
  const N_MINUTES = settings.new_product_limit_minutes;
  return products.map((product) => {
    const created = new Date(product.created_at);
    const isNew = now - created < N_MINUTES * 60 * 1000;
    return { ...product, is_new: isNew };
  });
}

// ─── Complex business logic (kept here to remove db/trx from routes) ──────────
export async function rejectBidder(productId, bidderId, sellerId) {
  let rejectedBidderInfo = null;
  let productInfo = null;
  let sellerInfo = null;

  await db.transaction(async (trx) => {
    const product = await trx("products")
      .where("id", productId)
      .forUpdate()
      .first();
    if (!product) throw new Error("Product not found");
    if (product.seller_id !== sellerId)
      throw new Error("Only the seller can reject bidders");

    const now = new Date();
    const endDate = new Date(product.end_at);
    if (product.is_sold !== null || endDate <= now || product.closed_at) {
      throw new Error("Can only reject bidders for active auctions");
    }

    const autoBid = await trx("auto_bidding")
      .where("product_id", productId)
      .where("bidder_id", bidderId)
      .first();
    if (!autoBid)
      throw new Error("This bidder has not placed a bid on this product");

    rejectedBidderInfo = await trx("users").where("id", bidderId).first();
    productInfo = product;
    sellerInfo = await trx("users").where("id", sellerId).first();

    await trx("rejected_bidders")
      .insert({
        product_id: productId,
        bidder_id: bidderId,
        seller_id: sellerId,
      })
      .onConflict(["product_id", "bidder_id"])
      .ignore();

    await trx("bidding_history")
      .where("product_id", productId)
      .where("bidder_id", bidderId)
      .del();
    await trx("auto_bidding")
      .where("product_id", productId)
      .where("bidder_id", bidderId)
      .del();

    const allAutoBids = await trx("auto_bidding")
      .where("product_id", productId)
      .orderBy("max_price", "desc");

    const bidderIdNum = parseInt(bidderId);
    const highestBidderIdNum = parseInt(product.highest_bidder_id);
    const wasHighestBidder = highestBidderIdNum === bidderIdNum;

    if (allAutoBids.length === 0) {
      await trx("products").where("id", productId).update({
        highest_bidder_id: null,
        current_price: product.starting_price,
        highest_max_price: null,
      });
    } else if (allAutoBids.length === 1) {
      const winner = allAutoBids[0];
      const newPrice = product.starting_price;
      await trx("products").where("id", productId).update({
        highest_bidder_id: winner.bidder_id,
        current_price: newPrice,
        highest_max_price: winner.max_price,
      });
      if (wasHighestBidder || product.current_price !== newPrice) {
        await trx("bidding_history").insert({
          product_id: productId,
          bidder_id: winner.bidder_id,
          current_price: newPrice,
        });
      }
    } else if (wasHighestBidder) {
      const firstBidder = allAutoBids[0];
      const secondBidder = allAutoBids[1];
      let newPrice = secondBidder.max_price + product.step_price;
      if (newPrice > firstBidder.max_price) newPrice = firstBidder.max_price;

      await trx("products").where("id", productId).update({
        highest_bidder_id: firstBidder.bidder_id,
        current_price: newPrice,
        highest_max_price: firstBidder.max_price,
      });

      const lastHistory = await trx("bidding_history")
        .where("product_id", productId)
        .orderBy("created_at", "desc")
        .first();
      if (!lastHistory || lastHistory.current_price !== newPrice) {
        await trx("bidding_history").insert({
          product_id: productId,
          bidder_id: firstBidder.bidder_id,
          current_price: newPrice,
        });
      }
    }
  });

  return { rejectedBidderInfo, productInfo, sellerInfo };
}

export async function buyNow(productId, userId, calcRatingPoint) {
  await db.transaction(async (trx) => {
    const product = await trx("products")
      .leftJoin("users as seller", "products.seller_id", "seller.id")
      .where("products.id", productId)
      .select("products.*", "seller.fullname as seller_name")
      .first();

    if (!product) throw new Error("Product not found");
    if (product.seller_id === userId)
      throw new Error("Seller cannot buy their own product");

    const now = new Date();
    const endDate = new Date(product.end_at);

    if (product.is_sold !== null)
      throw new Error("Product is no longer available");
    if (endDate <= now || product.closed_at)
      throw new Error("Auction has already ended");
    if (!product.buy_now_price)
      throw new Error("Buy Now option is not available for this product");

    const buyNowPrice = parseFloat(product.buy_now_price);

    const isRejected = await trx("rejected_bidders")
      .where({ product_id: productId, bidder_id: userId })
      .first();
    if (isRejected)
      throw new Error("You have been rejected from bidding on this product");

    if (!product.allow_unrated_bidder) {
      const ratingData = await calcRatingPoint(userId);
      const ratingPoint = ratingData ? ratingData.rating_point : 0;
      if (ratingPoint === 0)
        throw new Error("This product does not allow bidders without ratings");
    }

    await trx("products").where("id", productId).update({
      current_price: buyNowPrice,
      highest_bidder_id: userId,
      highest_max_price: buyNowPrice,
      end_at: now,
      closed_at: now,
      is_buy_now_purchase: true,
    });

    await trx("bidding_history").insert({
      product_id: productId,
      bidder_id: userId,
      current_price: buyNowPrice,
      is_buy_now: true,
    });
  });
}

/**
 * Hủy sản phẩm đấu giá:
 * - Kiểm tra quyền seller
 * - Hủy tất cả orders đang active liên quan
 * - Đánh dấu sản phẩm là cancelled
 */
export async function cancelProduct(productId, sellerId) {
  // Get product to verify seller
  const product = await db("products").where("id", productId).first();

  if (!product) {
    throw new Error("Product not found");
  }

  if (product.seller_id !== sellerId) {
    throw new Error("Unauthorized");
  }

  // Cancel any active orders for this product
  const activeOrders = await db("orders")
    .where("product_id", productId)
    .whereNotIn("status", ["completed", "cancelled"]);

  // Cancel all active orders
  for (let order of activeOrders) {
    await db("orders").where("id", order.id).update({
      status: "cancelled",
      cancelled_by: sellerId,
      cancellation_reason: "Seller cancelled the product",
      cancelled_at: new Date(),
    });
  }

  // Update product - mark as cancelled
  await updateProduct(productId, {
    is_sold: false,
    closed_at: new Date(),
  });

  // Return product data for route to use
  return product;
}
