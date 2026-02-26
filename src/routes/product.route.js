import express from "express";
import { isAuthenticated } from "../middlewares/auth.mdw.js";
import { sendMail } from "../utils/mailer.js";
import * as productService from "../services/product.service.js";
import * as biddingService from "../services/bidding.service.js";
import multer from "multer";
import path from "path";
const router = express.Router();

router.get("/category", async (req, res) => {
  const userId = req.session.authUser ? req.session.authUser.id : null;
  const sort = req.query.sort || "";
  const categoryId = req.query.catid;
  const page = parseInt(req.query.page) || 1;
  const limit = 3;
  const offset = (page - 1) * limit;

  // Check if category is level 1 (parent_id is null)
  const category = await productService.findByCategoryId(categoryId);

  let categoryIds = [categoryId];

  // If it's a level 1 category, include all child categories
  if (category && category.parent_id === null) {
    const childCategories =
      await productService.findChildCategoryIds(categoryId);
    const childIds = childCategories.map((cat) => cat.id);
    categoryIds = [categoryId, ...childIds];
  }

  const list = await productService.findByCategoryIds(
    categoryIds,
    limit,
    offset,
    sort,
    userId,
  );
  const products = await productService.prepareProductList(list);
  const total = await productService.countByCategoryIds(categoryIds);
  console.log("Total products in category:", total.count);
  const totalCount = parseInt(total.count) || 0;
  const nPages = Math.ceil(totalCount / limit);
  let from = (page - 1) * limit + 1;
  let to = page * limit;
  if (to > totalCount) to = totalCount;
  if (totalCount === 0) {
    from = 0;
    to = 0;
  }
  res.render("vwProduct/list", {
    products: products,
    totalCount,
    from,
    to,
    currentPage: page,
    totalPages: nPages,
    categoryId: categoryId,
    categoryName: category ? category.name : null,
    sort: sort,
  });
});

router.get("/search", async (req, res) => {
  const userId = req.session.authUser ? req.session.authUser.id : null;
  const q = req.query.q || "";
  const logic = req.query.logic || "and"; // 'and' or 'or'
  const sort = req.query.sort || "";

  // If keyword is empty, return empty results
  if (q.length === 0) {
    return res.render("vwProduct/list", {
      q: q,
      logic: logic,
      sort: sort,
      products: [],
      totalCount: 0,
      from: 0,
      to: 0,
      currentPage: 1,
      totalPages: 0,
    });
  }

  const limit = 3;
  const page = parseInt(req.query.page) || 1;
  const offset = (page - 1) * limit;

  // Pass keywords directly without modification
  // plainto_tsquery will handle tokenization automatically
  const keywords = q.trim();

  // Search in both product name and category
  const list = await productService.searchPageByKeywords(
    keywords,
    limit,
    offset,
    userId,
    logic,
    sort,
  );
  const products = await productService.prepareProductList(list);
  const total = await productService.countByKeywords(keywords, logic);
  const totalCount = parseInt(total.count) || 0;

  const nPages = Math.ceil(totalCount / limit);
  let from = (page - 1) * limit + 1;
  let to = page * limit;
  if (to > totalCount) to = totalCount;
  if (totalCount === 0) {
    from = 0;
    to = 0;
  }

  res.render("vwProduct/list", {
    products: products,
    totalCount,
    from,
    to,
    currentPage: page,
    totalPages: nPages,
    q: q,
    logic: logic,
    sort: sort,
  });
});

router.get("/detail", async (req, res) => {
  const userId = req.session.authUser ? req.session.authUser.id : null;
  const productId = req.query.id;
  const product = await productService.findByProductId2(productId, userId);
  const related_products = await productService.findRelatedProducts(productId);

  // Kiểm tra nếu không tìm thấy sản phẩm
  if (!product) {
    return res.status(404).render("404", { message: "Product not found" });
  }
  console.log("Product details:", product);
  // Determine product status
  const now = new Date();
  const endDate = new Date(product.end_at);
  let productStatus = "ACTIVE";

  // Auto-close auction if time expired and not yet closed
  if (endDate <= now && !product.closed_at && product.is_sold === null) {
    // Update closed_at to mark auction end time
    await productService.updateProduct(productId, { closed_at: endDate });
    product.closed_at = endDate; // Update local object
  }

  if (product.is_sold === true) {
    productStatus = "SOLD";
  } else if (product.is_sold === false) {
    productStatus = "CANCELLED";
  } else if (
    (endDate <= now || product.closed_at) &&
    product.highest_bidder_id
  ) {
    productStatus = "PENDING";
  } else if (endDate <= now && !product.highest_bidder_id) {
    productStatus = "EXPIRED";
  } else if (endDate > now && !product.closed_at) {
    productStatus = "ACTIVE";
  }

  // Authorization check: Non-ACTIVE products can only be viewed by seller or highest bidder
  if (productStatus !== "ACTIVE") {
    if (!userId) {
      // User not logged in, cannot view non-active products
      return res
        .status(403)
        .render("403", {
          message: "You do not have permission to view this product",
        });
    }

    const isSeller = product.seller_id === userId;
    const isHighestBidder = product.highest_bidder_id === userId;

    if (!isSeller && !isHighestBidder) {
      return res
        .status(403)
        .render("403", {
          message: "You do not have permission to view this product",
        });
    }
  }

  // Pagination for comments
  const commentPage = parseInt(req.query.commentPage) || 1;
  const commentsPerPage = 2; // 2 comments per page
  const offset = (commentPage - 1) * commentsPerPage;

  // Load description updates, bidding history, and comments in parallel
  const [descriptionUpdates, biddingHistory, comments, totalComments] =
    await Promise.all([
      productService.getDescriptionUpdates(productId),
      productService.getBiddingHistory(productId),
      productService.getCommentsByProductId(productId, commentsPerPage, offset),
      productService.countCommentsByProductId(productId),
    ]);

  // Load rejected bidders (only for seller)
  let rejectedBidders = [];
  if (req.session.authUser && product.seller_id === req.session.authUser.id) {
    rejectedBidders = await productService.getRejectedBidders(productId);
  }

  // Load replies for all comments in one batch to avoid N+1 query problem
  if (comments.length > 0) {
    const commentIds = comments.map((c) => c.id);
    const allReplies = await productService.getRepliesByCommentIds(commentIds);

    // Group replies by parent comment id
    const repliesMap = new Map();
    for (const reply of allReplies) {
      if (!repliesMap.has(reply.parent_id)) {
        repliesMap.set(reply.parent_id, []);
      }
      repliesMap.get(reply.parent_id).push(reply);
    }

    // Attach replies to their parent comments
    for (const comment of comments) {
      comment.replies = repliesMap.get(comment.id) || [];
    }
  }

  // Calculate total pages
  const totalPages = Math.ceil(totalComments / commentsPerPage);

  // Get flash messages from session
  const success_message = req.session.success_message;
  const error_message = req.session.error_message;
  delete req.session.success_message;
  delete req.session.error_message;

  // Get seller rating
  const sellerRatingObject = await productService.calculateRatingPoint(
    product.seller_id,
  );
  const sellerReviews = await productService.getReviewsByUserId(
    product.seller_id,
  );

  // Get bidder rating (if exists)
  let bidderRatingObject = { rating_point: null };
  let bidderReviews = [];
  if (product.highest_bidder_id) {
    bidderRatingObject = await productService.calculateRatingPoint(
      product.highest_bidder_id,
    );
    bidderReviews = await productService.getReviewsByUserId(
      product.highest_bidder_id,
    );
  }

  // Check if should show payment button (for seller or highest bidder when status is PENDING)
  let showPaymentButton = false;
  if (req.session.authUser && productStatus === "PENDING") {
    const userId = req.session.authUser.id;
    showPaymentButton =
      product.seller_id === userId || product.highest_bidder_id === userId;
  }

  res.render("vwProduct/details", {
    product,
    productStatus, // Pass status to view
    authUser: req.session.authUser, // Pass authUser for checking highest_bidder_id
    descriptionUpdates,
    biddingHistory,
    rejectedBidders,
    comments,
    success_message,
    error_message,
    related_products,
    seller_rating_point: sellerRatingObject.rating_point,
    seller_has_reviews: sellerReviews.length > 0,
    bidder_rating_point: bidderRatingObject.rating_point,
    bidder_has_reviews: bidderReviews.length > 0,
    commentPage,
    totalPages,
    totalComments,
    showPaymentButton,
  });
});

// ROUTE: BIDDING HISTORY PAGE (Requires Authentication)
router.get("/bidding-history", isAuthenticated, async (req, res) => {
  const productId = req.query.id;

  if (!productId) {
    return res.redirect("/");
  }

  try {
    // Get product information
    const product = await productService.findByProductId2(productId, null);

    if (!product) {
      return res.status(404).render("404", { message: "Product not found" });
    }

    // Load bidding history
    const biddingHistory = await productService.getBiddingHistory(productId);

    res.render("vwProduct/biddingHistory", {
      product,
      biddingHistory,
    });
  } catch (error) {
    console.error("Error loading bidding history:", error);
    res
      .status(500)
      .render("500", { message: "Unable to load bidding history" });
  }
});

// ROUTE 1: THÊM VÀO WATCHLIST (POST)
router.post("/watchlist", isAuthenticated, async (req, res) => {
  const userId = req.session.authUser.id;
  const productId = req.body.productId;

  const isInWatchlist = await productService.isInWatchlist(userId, productId);
  if (!isInWatchlist) {
    await productService.addToWatchlist(userId, productId);
  }

  // SỬA LẠI: Lấy địa chỉ trang trước đó từ header
  // Nếu không tìm thấy (trường hợp hiếm), quay về trang chủ '/'
  const retUrl = req.headers.referer || "/";
  res.redirect(retUrl);
});

// ROUTE 2: XÓA KHỎI WATCHLIST (DELETE)
router.delete("/watchlist", isAuthenticated, async (req, res) => {
  const userId = req.session.authUser.id;
  const productId = req.body.productId;

  await productService.removeFromWatchlist(userId, productId);

  // SỬA LẠI: Tương tự như trên
  const retUrl = req.headers.referer || "/";
  res.redirect(retUrl);
});

// ROUTE 3: ĐẶT GIÁ (POST) - Server-side rendering with automatic bidding
router.post("/bid", isAuthenticated, async (req, res) => {
  const userId = req.session.authUser.id;
  const productId = parseInt(req.body.productId);
  const bidAmount = parseFloat(req.body.bidAmount.replace(/,/g, "")); // Remove commas from input

  try {
    // Delegate all business logic to service layer
    const result = await biddingService.placeBid(productId, userId, bidAmount, {
      protocol: req.protocol,
      host: req.get("host"),
    });

    // Build success message
    let baseMessage = "";
    if (result.productSold) {
      if (result.newHighestBidderId === result.userId) {
        baseMessage = `Congratulations! You won the product with Buy Now price: ${result.newCurrentPrice.toLocaleString()} VND. Please proceed to payment.`;
      } else {
        baseMessage = `Product has been sold to another bidder at Buy Now price: ${result.newCurrentPrice.toLocaleString()} VND. Your bid helped reach the Buy Now threshold.`;
      }
    } else if (result.newHighestBidderId === result.userId) {
      baseMessage = `Bid placed successfully! Current price: ${result.newCurrentPrice.toLocaleString()} VND (Your max: ${result.bidAmount.toLocaleString()} VND)`;
    } else {
      baseMessage = `Bid placed! Another bidder is currently winning at ${result.newCurrentPrice.toLocaleString()} VND`;
    }

    // Add auto-extend notification if applicable
    if (result.autoExtended) {
      const extendedTimeStr = new Date(result.newEndTime).toLocaleString(
        "vi-VN",
      );
      baseMessage += ` | Auction extended to ${extendedTimeStr}`;
    }

    req.session.success_message = baseMessage;
    res.redirect(`/products/detail?id=${productId}`);
  } catch (error) {
    console.error("Bid error:", error);
    req.session.error_message =
      error.message || "An error occurred while placing bid. Please try again.";
    res.redirect(`/products/detail?id=${productId}`);
  }
});

// ROUTE: POST COMMENT
router.post("/comment", isAuthenticated, async (req, res) => {
  const { productId, content, parentId } = req.body;
  const userId = req.session.authUser.id;

  try {
    if (!content || content.trim().length === 0) {
      req.session.error_message = "Comment cannot be empty";
      return res.redirect(`/products/detail?id=${productId}`);
    }

    // Create comment
    await productService.createComment(
      productId,
      userId,
      content.trim(),
      parentId || null,
    );

    // Get product and users for email notification
    const product = await productService.findByProductId2(productId, null);
    const commenter = await productService.findUserById(userId);
    const seller = await productService.findUserById(product.seller_id);
    const productUrl = `${req.protocol}://${req.get("host")}/products/detail?id=${productId}`;

    // Check if the commenter is the seller (seller is replying)
    const isSellerReplying = userId === product.seller_id;

    if (isSellerReplying && parentId) {
      // Seller is replying to a question - notify all bidders and commenters
      const bidders = await productService.getUniqueBidders(productId);
      const commenters = await productService.getUniqueCommenters(productId);

      // Combine and remove duplicates (exclude seller)
      const recipientsMap = new Map();

      bidders.forEach((b) => {
        if (b.id !== product.seller_id && b.email) {
          recipientsMap.set(b.id, { email: b.email, fullname: b.fullname });
        }
      });

      commenters.forEach((c) => {
        if (c.id !== product.seller_id && c.email) {
          recipientsMap.set(c.id, { email: c.email, fullname: c.fullname });
        }
      });

      // Send email to each recipient
      for (const [recipientId, recipient] of recipientsMap) {
        try {
          await sendMail({
            to: recipient.email,
            subject: `Seller answered a question on: ${product.name}`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2 style="color: #667eea;">Seller Response on Product</h2>
                <p>Dear <strong>${recipient.fullname}</strong>,</p>
                <p>The seller has responded to a question on a product you're interested in:</p>
                <div style="background-color: #f8f9fa; padding: 20px; border-radius: 10px; margin: 20px 0;">
                  <p><strong>Product:</strong> ${product.name}</p>
                  <p><strong>Seller:</strong> ${seller.fullname}</p>
                  <p><strong>Answer:</strong></p>
                  <p style="background-color: white; padding: 15px; border-radius: 5px; border-left: 4px solid #667eea;">${content}</p>
                </div>
                <div style="text-align: center; margin: 30px 0;">
                  <a href="${productUrl}" style="display: inline-block; background-color: #667eea; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
                    View Product
                  </a>
                </div>
                <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                <p style="color: #888; font-size: 12px;">This is an automated message from Online Auction. Please do not reply to this email.</p>
              </div>
            `,
          });
        } catch (emailError) {
          console.error(
            `Failed to send email to ${recipient.email}:`,
            emailError,
          );
        }
      }
      console.log(
        `Seller reply notification sent to ${recipientsMap.size} recipients`,
      );
    } else if (seller && seller.email && userId !== product.seller_id) {
      // Non-seller commenting - send email to seller
      if (parentId) {
        // This is a reply - send "New Reply" email
        await sendMail({
          to: seller.email,
          subject: `New reply on your product: ${product.name}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #667eea;">New Reply on Your Product</h2>
              <div style="background-color: #f8f9fa; padding: 20px; border-radius: 10px; margin: 20px 0;">
                <p><strong>Product:</strong> ${product.name}</p>
                <p><strong>From:</strong> ${commenter.fullname}</p>
                <p><strong>Reply:</strong></p>
                <p style="background-color: white; padding: 15px; border-radius: 5px;">${content}</p>
              </div>
              <div style="text-align: center; margin: 30px 0;">
                <a href="${productUrl}" style="display: inline-block; background-color: #667eea; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
                  View Product & Reply
                </a>
              </div>
            </div>
          `,
        });
      } else {
        // This is a new question - send "New Question" email
        await sendMail({
          to: seller.email,
          subject: `New question about your product: ${product.name}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #667eea;">New Question About Your Product</h2>
              <div style="background-color: #f8f9fa; padding: 20px; border-radius: 10px; margin: 20px 0;">
                <p><strong>Product:</strong> ${product.name}</p>
                <p><strong>From:</strong> ${commenter.fullname}</p>
                <p><strong>Question:</strong></p>
                <p style="background-color: white; padding: 15px; border-radius: 5px;">${content}</p>
              </div>
              <div style="text-align: center; margin: 30px 0;">
                <a href="${productUrl}" style="display: inline-block; background-color: #667eea; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
                  View Product & Answer
                </a>
              </div>
            </div>
          `,
        });
      }
    }

    req.session.success_message = "Comment posted successfully!";
    res.redirect(`/products/detail?id=${productId}`);
  } catch (error) {
    console.error("Post comment error:", error);
    req.session.error_message = "Failed to post comment. Please try again.";
    res.redirect(`/products/detail?id=${productId}`);
  }
});

// ROUTE 4: GET BIDDING HISTORY
router.get("/bid-history/:productId", async (req, res) => {
  try {
    const productId = parseInt(req.params.productId);
    const history = await productService.getBiddingHistory(productId);
    res.json({ success: true, data: history });
  } catch (error) {
    console.error("Get bid history error:", error);
    res
      .status(500)
      .json({ success: false, message: "Unable to load bidding history" });
  }
  const result = await productService.findByProductId(productId);
  const relatedProducts = await productService.findRelatedProducts(productId);
  const product = {
    thumbnail: result[0].thumbnail,
    sub_images: result.reduce((acc, curr) => {
      if (curr.img_link) {
        acc.push(curr.img_link);
      }
      return acc;
    }, []),
    id: result[0].id,
    name: result[0].name,
    starting_price: result[0].starting_price,
    current_price: result[0].current_price,
    seller_id: result[0].seller_id,
    seller_fullname: result[0].seller_name,
    seller_rating:
      result[0].seller_rating_plus /
      (result[0].seller_rating_plus + result[0].seller_rating_minus),
    seller_member_since: new Date(result[0].seller_created_at).getFullYear(),
    buy_now_price: result[0].buy_now_price,
    seller_id: result[0].seller_id,
    hightest_bidder_id: result[0].highest_bidder_id,
    bidder_name: result[0].bidder_name,
    category_name: result[0].category_name,
    bid_count: result[0].bid_count,
    created_at: result[0].created_at,
    end_at: result[0].end_at,
    description: result[0].description,
    related_products: relatedProducts,
  };
  res.render("vwProduct/details", { product });
});

// ROUTE: COMPLETE ORDER PAGE (For PENDING products)
router.get("/complete-order", isAuthenticated, async (req, res) => {
  const userId = req.session.authUser.id;
  const productId = req.query.id;

  if (!productId) {
    return res.redirect("/");
  }

  const product = await productService.findByProductId2(productId, userId);

  if (!product) {
    return res.status(404).render("404", { message: "Product not found" });
  }

  // Determine product status
  const now = new Date();
  const endDate = new Date(product.end_at);
  let productStatus = "ACTIVE";

  if (product.is_sold === true) {
    productStatus = "SOLD";
  } else if (product.is_sold === false) {
    productStatus = "CANCELLED";
  } else if (
    (endDate <= now || product.closed_at) &&
    product.highest_bidder_id
  ) {
    productStatus = "PENDING";
  } else if (endDate <= now && !product.highest_bidder_id) {
    productStatus = "EXPIRED";
  }

  // Only PENDING products can access this page
  if (productStatus !== "PENDING") {
    return res.redirect(`/products/detail?id=${productId}`);
  }

  // Only seller or highest bidder can access
  const isSeller = product.seller_id === userId;
  const isHighestBidder = product.highest_bidder_id === userId;

  if (!isSeller && !isHighestBidder) {
    return res
      .status(403)
      .render("403", {
        message: "You do not have permission to access this page",
      });
  }

  // Fetch or create order
  let order = await productService.findOrderByProductId(productId);

  if (!order) {
    // Auto-create order if not exists (trigger should handle this, but fallback)
    const orderData = {
      product_id: productId,
      buyer_id: product.highest_bidder_id,
      seller_id: product.seller_id,
      final_price: product.current_price || product.highest_bid || 0,
    };
    await productService.createOrder(orderData);
    order = await productService.findOrderByProductId(productId);
  }

  // Fetch invoices
  let paymentInvoice = await productService.getPaymentInvoice(order.id);
  let shippingInvoice = await productService.getShippingInvoice(order.id);

  // Parse PostgreSQL arrays to JavaScript arrays
  if (paymentInvoice && paymentInvoice.payment_proof_urls) {
    console.log(
      "Original payment_proof_urls:",
      paymentInvoice.payment_proof_urls,
    );
    console.log("Type:", typeof paymentInvoice.payment_proof_urls);

    if (typeof paymentInvoice.payment_proof_urls === "string") {
      // PostgreSQL returns array as string like: {url1,url2,url3}
      paymentInvoice.payment_proof_urls = paymentInvoice.payment_proof_urls
        .replace(/^\{/, "")
        .replace(/\}$/, "")
        .split(",")
        .filter((url) => url);
      console.log(
        "Parsed payment_proof_urls:",
        paymentInvoice.payment_proof_urls,
      );
    }
  }

  if (shippingInvoice && shippingInvoice.shipping_proof_urls) {
    if (typeof shippingInvoice.shipping_proof_urls === "string") {
      shippingInvoice.shipping_proof_urls = shippingInvoice.shipping_proof_urls
        .replace(/^\{/, "")
        .replace(/\}$/, "")
        .split(",")
        .filter((url) => url);
    }
  }

  // Fetch chat messages
  const messages = await productService.getOrderMessages(order.id);

  res.render("vwProduct/complete-order", {
    product,
    order,
    paymentInvoice,
    shippingInvoice,
    messages,
    isSeller,
    isHighestBidder,
    currentUserId: userId,
  });
});

// ===================================================================================
// IMAGE UPLOAD FOR PAYMENT/SHIPPING PROOFS
// ===================================================================================

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "public/uploads/");
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + "-" + file.originalname);
  },
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
  fileFilter: function (req, file, cb) {
    const allowedTypes = /jpeg|jpg|png|gif/;
    const extname = allowedTypes.test(
      path.extname(file.originalname).toLowerCase(),
    );
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error("Chỉ chấp nhận file ảnh (jpg, png, gif)!"));
    }
  },
});

router.post(
  "/order/upload-images",
  isAuthenticated,
  upload.array("images", 5),
  async (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: "No files uploaded" });
      }

      const urls = req.files.map((file) => `uploads/${file.filename}`);
      res.json({ success: true, urls });
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).json({ error: error.message || "Upload failed" });
    }
  },
);

// ===================================================================================
// ORDER PAYMENT & SHIPPING ROUTES
// ===================================================================================

// Submit payment (Buyer)
router.post(
  "/order/:orderId/submit-payment",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;
      const {
        payment_method,
        payment_proof_urls,
        note,
        shipping_address,
        shipping_phone,
      } = req.body;

      // Verify user is buyer
      const order = await productService.findOrderById(orderId);
      if (!order || order.buyer_id !== userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Create payment invoice
      await productService.createPaymentInvoice({
        order_id: orderId,
        issuer_id: userId,
        payment_method,
        payment_proof_urls,
        note,
      });

      // Update order
      await productService.updateOrderShippingInfo(orderId, {
        shipping_address,
        shipping_phone,
      });

      await productService.updateOrderStatus(
        orderId,
        "payment_submitted",
        userId,
      );

      res.json({ success: true, message: "Payment submitted successfully" });
    } catch (error) {
      console.error("Submit payment error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to submit payment" });
    }
  },
);

// Confirm payment (Seller)
router.post(
  "/order/:orderId/confirm-payment",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;

      // Verify user is seller
      const order = await productService.findOrderById(orderId);
      if (!order || order.seller_id !== userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Verify payment invoice
      const paymentInvoice = await productService.getPaymentInvoice(orderId);
      if (!paymentInvoice) {
        return res.status(400).json({ error: "No payment invoice found" });
      }

      await productService.verifyInvoice(paymentInvoice.id);
      await productService.updateOrderStatus(
        orderId,
        "payment_confirmed",
        userId,
      );

      res.json({ success: true, message: "Payment confirmed successfully" });
    } catch (error) {
      console.error("Confirm payment error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to confirm payment" });
    }
  },
);

// Submit shipping (Seller)
router.post(
  "/order/:orderId/submit-shipping",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;
      const { tracking_number, shipping_provider, shipping_proof_urls, note } =
        req.body;

      // Verify user is seller
      const order = await productService.findOrderById(orderId);
      if (!order || order.seller_id !== userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Create shipping invoice
      await productService.createShippingInvoice({
        order_id: orderId,
        issuer_id: userId,
        tracking_number,
        shipping_provider,
        shipping_proof_urls,
        note,
      });

      await productService.updateOrderStatus(orderId, "shipped", userId);

      res.json({
        success: true,
        message: "Shipping info submitted successfully",
      });
    } catch (error) {
      console.error("Submit shipping error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to submit shipping" });
    }
  },
);

// Confirm delivery (Buyer)
router.post(
  "/order/:orderId/confirm-delivery",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;

      // Verify user is buyer
      const order = await productService.findOrderById(orderId);
      if (!order || order.buyer_id !== userId) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      await productService.updateOrderStatus(orderId, "delivered", userId);

      res.json({ success: true, message: "Delivery confirmed successfully" });
    } catch (error) {
      console.error("Confirm delivery error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to confirm delivery" });
    }
  },
);

// Submit rating (Both)
router.post(
  "/order/:orderId/submit-rating",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;
      const { rating, comment } = req.body;

      // Verify user is buyer or seller
      const order = await productService.findOrderById(orderId);
      if (!order || (order.buyer_id !== userId && order.seller_id !== userId)) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Determine who is being rated
      const isBuyer = order.buyer_id === userId;
      const reviewerId = userId;
      const revieweeId = isBuyer ? order.seller_id : order.buyer_id;

      // Convert rating to number (positive = 1, negative = -1)
      const ratingValue = rating === "positive" ? 1 : -1;

      // Check if already rated
      const existingReview =
        await productService.findReviewByReviewerAndProduct(
          reviewerId,
          order.product_id,
        );

      if (existingReview) {
        // Update existing review
        await productService.updateReviewByReviewerAndProduct(
          reviewerId,
          order.product_id,
          {
            rating: ratingValue,
            comment: comment || null,
          },
        );
      } else {
        // Create new review (using existing create function)
        await productService.createReview({
          reviewer_id: reviewerId,
          reviewed_user_id: revieweeId,
          product_id: order.product_id,
          rating: ratingValue,
          comment: comment || null,
        });
      }

      // Check if both parties have completed (rated or skipped)
      const buyerReview = await productService.getProductReview(
        order.buyer_id,
        order.seller_id,
        order.product_id,
      );
      const sellerReview = await productService.getProductReview(
        order.seller_id,
        order.buyer_id,
        order.product_id,
      );

      if (buyerReview && sellerReview) {
        // Both completed, mark order as completed
        await productService.updateOrderStatus(orderId, "completed", userId);

        // Update product as sold and set closed_at to payment completion time
        await productService.updateProduct(order.product_id, {
          is_sold: true,
          closed_at: new Date(),
        });
      }

      res.json({ success: true, message: "Rating submitted successfully" });
    } catch (error) {
      console.error("Submit rating error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to submit rating" });
    }
  },
);

// Complete transaction without rating (skip)
router.post(
  "/order/:orderId/complete-transaction",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;

      // Verify user is buyer or seller
      const order = await productService.findOrderById(orderId);
      if (!order || (order.buyer_id !== userId && order.seller_id !== userId)) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      // Determine who is being rated
      const isBuyer = order.buyer_id === userId;
      const reviewerId = userId;
      const revieweeId = isBuyer ? order.seller_id : order.buyer_id;

      // Create review record with rating=0 to indicate "skipped"
      const existingReview =
        await productService.findReviewByReviewerAndProduct(
          reviewerId,
          order.product_id,
        );

      if (!existingReview) {
        await productService.createReview({
          reviewer_id: reviewerId,
          reviewed_user_id: revieweeId,
          product_id: order.product_id,
          rating: 0, // 0 means skipped
          comment: null,
        });
      }

      // Check if both parties have completed (rated or skipped)
      const buyerReview = await productService.getProductReview(
        order.buyer_id,
        order.seller_id,
        order.product_id,
      );
      const sellerReview = await productService.getProductReview(
        order.seller_id,
        order.buyer_id,
        order.product_id,
      );

      if (buyerReview && sellerReview) {
        // Both completed, mark order as completed
        await productService.updateOrderStatus(orderId, "completed", userId);

        // Update product as sold and set closed_at to payment completion time
        await productService.updateProduct(order.product_id, {
          is_sold: true,
          closed_at: new Date(),
        });
      }

      res.json({ success: true, message: "Transaction completed" });
    } catch (error) {
      console.error("Complete transaction error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to complete transaction" });
    }
  },
);

// Send message (Chat)
router.post(
  "/order/:orderId/send-message",
  isAuthenticated,
  async (req, res) => {
    try {
      const orderId = req.params.orderId;
      const userId = req.session.authUser.id;
      const { message } = req.body;

      // Verify user is buyer or seller
      const order = await productService.findOrderById(orderId);
      if (!order || (order.buyer_id !== userId && order.seller_id !== userId)) {
        return res.status(403).json({ error: "Unauthorized" });
      }

      await productService.sendOrderMessage({
        order_id: orderId,
        sender_id: userId,
        message,
      });

      res.json({ success: true, message: "Message sent successfully" });
    } catch (error) {
      console.error("Send message error:", error);
      res
        .status(500)
        .json({ error: error.message || "Failed to send message" });
    }
  },
);

// Get chat messages for an order
router.get("/order/:orderId/messages", isAuthenticated, async (req, res) => {
  try {
    const orderId = req.params.orderId;
    const userId = req.session.authUser.id;

    // Verify user is buyer or seller
    const order = await productService.findOrderById(orderId);
    if (!order || (order.buyer_id !== userId && order.seller_id !== userId)) {
      return res.status(403).json({ error: "Unauthorized" });
    }

    // Get messages
    const messages = await productService.getOrderMessages(orderId);

    // Generate HTML for messages
    let messagesHtml = "";
    messages.forEach((msg) => {
      const isSent = msg.sender_id === userId;
      const messageClass = isSent ? "text-end" : "";
      const bubbleClass = isSent ? "sent" : "received";

      // Format date: HH:mm:ss DD/MM/YYYY
      const msgDate = new Date(msg.created_at);
      const year = msgDate.getFullYear();
      const month = String(msgDate.getMonth() + 1).padStart(2, "0");
      const day = String(msgDate.getDate()).padStart(2, "0");
      const hour = String(msgDate.getHours()).padStart(2, "0");
      const minute = String(msgDate.getMinutes()).padStart(2, "0");
      const second = String(msgDate.getSeconds()).padStart(2, "0");
      const formattedDate = `${hour}:${minute}:${second} ${day}/${month}/${year}`;

      messagesHtml += `
        <div class="chat-message ${messageClass}">
          <div class="chat-bubble ${bubbleClass}">
            <div>${msg.message}</div>
            <div style="font-size: 0.7rem; margin-top: 3px; opacity: 0.8;">${formattedDate}</div>
          </div>
        </div>
      `;
    });

    res.json({ success: true, messagesHtml });
  } catch (error) {
    console.error("Get messages error:", error);
    res.status(500).json({ error: error.message || "Failed to get messages" });
  }
});

// ROUTE: REJECT BIDDER (POST) - Seller rejects a bidder from a product
router.post("/reject-bidder", isAuthenticated, async (req, res) => {
  const { productId, bidderId } = req.body;
  const sellerId = req.session.authUser.id;

  try {
    const { rejectedBidderInfo, productInfo, sellerInfo } =
      await productService.rejectBidder(productId, bidderId, sellerId);

    // Send email notification to rejected bidder (outside transaction) - asynchronously
    if (rejectedBidderInfo && rejectedBidderInfo.email && productInfo) {
      // Don't await - send email in background
      sendMail({
        to: rejectedBidderInfo.email,
        subject: `Your bid has been rejected: ${productInfo.name}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <div style="background: linear-gradient(135deg, #dc3545 0%, #c82333 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
              <h1 style="color: white; margin: 0;">Bid Rejected</h1>
            </div>
            <div style="background-color: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
              <p>Dear <strong>${rejectedBidderInfo.fullname}</strong>,</p>
              <p>We regret to inform you that the seller has rejected your bid on the following product:</p>
              <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #dc3545;">
                <h3 style="margin: 0 0 10px 0; color: #333;">${productInfo.name}</h3>
                <p style="margin: 5px 0; color: #666;"><strong>Seller:</strong> ${sellerInfo ? sellerInfo.fullname : "N/A"}</p>
              </div>
              <p style="color: #666;">This means you can no longer place bids on this specific product. Your previous bids on this product have been removed.</p>
              <p style="color: #666;">You can still participate in other auctions on our platform.</p>
              <div style="text-align: center; margin: 30px 0;">
                <a href="${req.protocol}://${req.get("host")}/" style="display: inline-block; background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
                  Browse Other Auctions
                </a>
              </div>
              <p style="color: #888; font-size: 13px;">If you believe this was done in error, please contact our support team.</p>
            </div>
            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="color: #888; font-size: 12px; text-align: center;">This is an automated message from Online Auction. Please do not reply to this email.</p>
          </div>
        `,
      })
        .then(() => {
          console.log(
            `Rejection email sent to ${rejectedBidderInfo.email} for product #${productId}`,
          );
        })
        .catch((emailError) => {
          console.error("Failed to send rejection email:", emailError);
        });
    }

    res.json({ success: true, message: "Bidder rejected successfully" });
  } catch (error) {
    console.error("Error rejecting bidder:", error);
    res.status(400).json({
      success: false,
      message: error.message || "Failed to reject bidder",
    });
  }
});

// ROUTE: UNREJECT BIDDER (POST) - Seller removes a bidder from rejected list
router.post("/unreject-bidder", isAuthenticated, async (req, res) => {
  const { productId, bidderId } = req.body;
  const sellerId = req.session.authUser.id;

  try {
    // Verify product ownership
    const product = await productService.findByProductId2(productId, sellerId);

    if (!product) {
      throw new Error("Product not found");
    }

    if (product.seller_id !== sellerId) {
      throw new Error("Only the seller can unreject bidders");
    }

    // Check product status - only allow unrejection for ACTIVE products
    const now = new Date();
    const endDate = new Date(product.end_at);

    if (product.is_sold !== null || endDate <= now || product.closed_at) {
      throw new Error("Can only unreject bidders for active auctions");
    }

    // Remove from rejected_bidders table
    await productService.unrejectBidder(productId, bidderId);

    res.json({
      success: true,
      message: "Bidder can now bid on this product again",
    });
  } catch (error) {
    console.error("Error unrejecting bidder:", error);
    res.status(400).json({
      success: false,
      message: error.message || "Failed to unreject bidder",
    });
  }
});

// ROUTE: BUY NOW (POST) - Bidder directly purchases product at buy now price
router.post("/buy-now", isAuthenticated, async (req, res) => {
  const { productId } = req.body;
  const userId = req.session.authUser.id;

  try {
    await productService.buyNow(
      productId,
      userId,
      productService.calculateRatingPoint,
    );

    res.json({
      success: true,
      message:
        "Congratulations! You have successfully purchased the product at Buy Now price. Please proceed to payment.",
      redirectUrl: `/products/complete-order?id=${productId}`,
    });
  } catch (error) {
    console.error("Buy Now error:", error);
    res.status(400).json({
      success: false,
      message: error.message || "Failed to purchase product",
    });
  }
});

// ROUTE: Seller Ratings Page
router.get("/seller/:sellerId/ratings", async (req, res) => {
  try {
    const sellerId = parseInt(req.params.sellerId);

    if (!sellerId) {
      return res.redirect("/");
    }

    // Get seller info
    const seller = await productService.findUserById(sellerId);
    if (!seller) {
      return res.redirect("/");
    }

    // Get rating point
    const ratingData = await productService.calculateRatingPoint(sellerId);
    const rating_point = ratingData ? ratingData.rating_point : 0;

    // Get all reviews
    const reviews = await productService.getReviewsByUserId(sellerId);

    // Calculate statistics
    const totalReviews = reviews.length;
    const positiveReviews = reviews.filter((r) => r.rating === 1).length;
    const negativeReviews = reviews.filter((r) => r.rating === -1).length;

    res.render("vwProduct/seller-ratings", {
      sellerName: seller.fullname,
      rating_point,
      totalReviews,
      positiveReviews,
      negativeReviews,
      reviews,
    });
  } catch (error) {
    console.error("Error loading seller ratings page:", error);
    res.redirect("/");
  }
});

// ROUTE: Bidder Ratings Page
router.get("/bidder/:bidderId/ratings", async (req, res) => {
  try {
    const bidderId = parseInt(req.params.bidderId);

    if (!bidderId) {
      return res.redirect("/");
    }

    // Get bidder info
    const bidder = await productService.findUserById(bidderId);
    if (!bidder) {
      return res.redirect("/");
    }

    // Get rating point
    const ratingData = await productService.calculateRatingPoint(bidderId);
    const rating_point = ratingData ? ratingData.rating_point : 0;

    // Get all reviews
    const reviews = await productService.getReviewsByUserId(bidderId);

    // Calculate statistics
    const totalReviews = reviews.length;
    const positiveReviews = reviews.filter((r) => r.rating === 1).length;
    const negativeReviews = reviews.filter((r) => r.rating === -1).length;

    // Mask bidder name
    const maskedName = bidder.fullname
      ? bidder.fullname
          .split("")
          .map((char, index) => (index % 2 === 0 ? char : "*"))
          .join("")
      : "";

    res.render("vwProduct/bidder-ratings", {
      bidderName: maskedName,
      rating_point,
      totalReviews,
      positiveReviews,
      negativeReviews,
      reviews,
    });
  } catch (error) {
    console.error("Error loading bidder ratings page:", error);
    res.redirect("/");
  }
});

export default router;
