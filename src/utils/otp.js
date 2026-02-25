/**
 * OTP Utility
 * Chứa toàn bộ logic sinh OTP, lưu DB và gửi email.
 * Các handler trong route chỉ cần gọi sendOtp() – không cần lặp lại logic.
 */

import * as userModel from "../models/user.model.js";
import { sendMail } from "./mailer.js";
import { otpVerifyEmail, otpResetPassword } from "./emailTemplates.js";

const OTP_EXPIRY_MS = 15 * 60 * 1000; // 15 phút

/**
 * Sinh một chuỗi OTP 6 chữ số ngẫu nhiên.
 * @returns {string}
 */
export function generateOtp() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

/**
 * Tạo và lưu OTP vào DB, sau đó gửi email cho user.
 *
 * @param {object} user       - Object user (phải có: id, fullname, email)
 * @param {'verify_email'|'reset_password'} purpose - Mục đích của OTP
 * @param {string} [verifyUrl]  - URL xác thực (chỉ dùng cho verify_email khi signup)
 * @returns {Promise<string>}  - Trả về otpCode đã tạo
 */
export async function sendOtp(user, purpose, verifyUrl = null) {
  const otpCode = generateOtp();
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS);

  // Lưu OTP vào DB
  await userModel.createOtp({
    user_id: user.id,
    otp_code: otpCode,
    purpose,
    expires_at: expiresAt,
  });

  // Chọn template phù hợp với mục đích
  const emailContent =
    purpose === "reset_password"
      ? otpResetPassword(otpCode, user.fullname)
      : otpVerifyEmail(otpCode, user.fullname, verifyUrl);

  // Gửi email
  await sendMail({ to: user.email, ...emailContent });

  return otpCode;
}
