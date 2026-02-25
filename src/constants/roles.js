/**
 * ROLES – Single Source of Truth cho toàn bộ role trong hệ thống.
 * Thêm role mới: chỉ sửa file này, tất cả nơi còn lại tự động cập nhật.
 * Giá trị phải khớp với cột `role` trong bảng `users` của database.
 */
export const ROLES = {
  ADMIN: "admin",
  SELLER: "seller",
  BIDDER: "bidder",
};
