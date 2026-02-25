/**
 * Product Status Utility – Single Source of Truth
 *
 * Toàn bộ logic xác định trạng thái sản phẩm tập trung tại đây.
 * Mọi route / service đều gọi hàm này, KHÔNG tự tính lại.
 * Thêm trạng thái mới: chỉ cần sửa file này.
 */

export const STATUS = {
  SOLD: "SOLD",
  CANCELLED: "CANCELLED",
  PENDING: "PENDING",
  EXPIRED: "EXPIRED",
  ACTIVE: "ACTIVE",
};

/**
 * Xác định trạng thái hiện tại của một sản phẩm đấu giá.
 * @param {object} product - Object sản phẩm (phải có: is_sold, end_at, closed_at, highest_bidder_id)
 * @returns {string} Một trong các giá trị của STATUS
 */
export function determineProductStatus(product) {
  const now = new Date();
  const endDate = new Date(product.end_at);

  if (product.is_sold === true) return STATUS.SOLD;
  if (product.is_sold === false) return STATUS.CANCELLED;

  const hasEnded = endDate <= now || Boolean(product.closed_at);

  if (hasEnded && product.highest_bidder_id) return STATUS.PENDING;
  if (hasEnded && !product.highest_bidder_id) return STATUS.EXPIRED;

  return STATUS.ACTIVE;
}
