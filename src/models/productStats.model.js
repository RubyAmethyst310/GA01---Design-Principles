/**
 * productStats.model.js
 * Chứa các hàm thống kê nghiệp vụ của seller.
 * Tách khỏi product.model.js để model chính chỉ giữ CRUD + query thuần.
 */
import db from "../utils/db.js";

export function countProductsBySellerId(sellerId) {
  return db("products")
    .where("seller_id", sellerId)
    .count("id as count")
    .first();
}

export function countActiveProductsBySellerId(sellerId) {
  return db("products")
    .where("seller_id", sellerId)
    .where("end_at", ">", new Date())
    .whereNull("closed_at")
    .count("id as count")
    .first();
}

export function countSoldProductsBySellerId(sellerId) {
  return db("products")
    .where("seller_id", sellerId)
    .where("end_at", "<=", new Date())
    .where("is_sold", true)
    .count("id as count")
    .first();
}

export function countPendingProductsBySellerId(sellerId) {
  return db("products")
    .where("seller_id", sellerId)
    .where(function () {
      this.where("end_at", "<=", new Date()).orWhereNotNull("closed_at");
    })
    .whereNotNull("highest_bidder_id")
    .whereNull("is_sold")
    .count("id as count")
    .first();
}

export function countExpiredProductsBySellerId(sellerId) {
  return db("products")
    .where("seller_id", sellerId)
    .where(function () {
      this.where(function () {
        this.where("end_at", "<=", new Date()).whereNull("highest_bidder_id");
      }).orWhere("is_sold", false);
    })
    .count("id as count")
    .first();
}

export async function getSellerStats(sellerId) {
  const [
    total,
    active,
    sold,
    pending,
    expired,
    pendingRevenue,
    completedRevenue,
  ] = await Promise.all([
    countProductsBySellerId(sellerId),
    countActiveProductsBySellerId(sellerId),
    countSoldProductsBySellerId(sellerId),
    countPendingProductsBySellerId(sellerId),
    countExpiredProductsBySellerId(sellerId),
    // Pending Revenue: Sản phẩm hết hạn hoặc closed, có người thắng nhưng chưa thanh toán
    db("products")
      .where("seller_id", sellerId)
      .where(function () {
        this.where("end_at", "<=", new Date()).orWhereNotNull("closed_at");
      })
      .whereNotNull("highest_bidder_id")
      .whereNull("is_sold")
      .sum("current_price as revenue")
      .first(),
    // Completed Revenue: Sản phẩm đã bán thành công
    db("products")
      .where("seller_id", sellerId)
      .where("is_sold", true)
      .sum("current_price as revenue")
      .first(),
  ]);

  const pendingRev = parseFloat(pendingRevenue.revenue) || 0;
  const completedRev = parseFloat(completedRevenue.revenue) || 0;

  return {
    total_products: parseInt(total.count) || 0,
    active_products: parseInt(active.count) || 0,
    sold_products: parseInt(sold.count) || 0,
    pending_products: parseInt(pending.count) || 0,
    expired_products: parseInt(expired.count) || 0,
    pending_revenue: pendingRev,
    completed_revenue: completedRev,
    total_revenue: pendingRev + completedRev,
  };
}

export async function getSoldProductsStats(sellerId) {
  const result = await db("products")
    .where("seller_id", sellerId)
    .where("end_at", "<=", new Date())
    .where("is_sold", true)
    .select(
      db.raw("COUNT(products.id) as total_sold"),
      db.raw("COALESCE(SUM(products.current_price), 0) as total_revenue"),
      db.raw(`
        COALESCE(SUM((
          SELECT COUNT(*)
          FROM bidding_history
          WHERE bidding_history.product_id = products.id
        )), 0) as total_bids
      `),
    )
    .first();

  return {
    total_sold: parseInt(result.total_sold) || 0,
    total_revenue: parseFloat(result.total_revenue) || 0,
    total_bids: parseInt(result.total_bids) || 0,
  };
}

export async function getPendingProductsStats(sellerId) {
  const result = await db("products")
    .where("seller_id", sellerId)
    .where(function () {
      this.where("end_at", "<=", new Date()).orWhereNotNull("closed_at");
    })
    .whereNotNull("highest_bidder_id")
    .whereNull("is_sold")
    .select(
      db.raw("COUNT(products.id) as total_pending"),
      db.raw("COALESCE(SUM(products.current_price), 0) as pending_revenue"),
      db.raw(`
        COALESCE(SUM((
          SELECT COUNT(*)
          FROM bidding_history
          WHERE bidding_history.product_id = products.id
        )), 0) as total_bids
      `),
    )
    .first();

  return {
    total_pending: parseInt(result.total_pending) || 0,
    pending_revenue: parseFloat(result.pending_revenue) || 0,
    total_bids: parseInt(result.total_bids) || 0,
  };
}
