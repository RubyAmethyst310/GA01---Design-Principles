/**
 * Email Templates
 * Chứa toàn bộ HTML template email, tách biệt hoàn toàn khỏi business logic.
 * Mọi thay đổi giao diện email chỉ cần sửa tại đây.
 */

const BASE_URL = process.env.BASE_URL || "http://localhost:3005";

// --- SHELL CHUNG ---
function emailShell(headerColor, headerTitle, bodyHtml) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${headerColor}); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
        <h1 style="color: white; margin: 0;">${headerTitle}</h1>
      </div>
      <div style="background-color: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
        ${bodyHtml}
      </div>
      <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
      <p style="color: #888; font-size: 12px; text-align: center;">
        This is an automated message from Online Auction. Please do not reply to this email.
      </p>
    </div>
  `;
}

// --- OTP TEMPLATES ---

/**
 * Template OTP xác thực email (sau khi đăng ký)
 */
export function otpVerifyEmail(otpCode, userName, verifyUrl = null) {
  const linkSection = verifyUrl
    ? `<p>You can enter this code on the verification page, or click the link below:</p>
       <p><a href="${verifyUrl}">Verify your email</a></p>`
    : "";

  const body = `
    <p>Hi <strong>${userName}</strong>,</p>
    <p>Thank you for registering at Online Auction.</p>
    <p>Your OTP code is: <b style="font-size: 24px;">${otpCode}</b></p>
    <p>This code will expire in 15 minutes.</p>
    ${linkSection}
    <p>If you did not register, please ignore this email.</p>
  `;
  return {
    subject: "Verify your Online Auction account",
    html: emailShell("#667eea 0%, #764ba2 100%", "✉ Email Verification", body),
  };
}

/**
 * Template OTP đặt lại mật khẩu
 */
export function otpResetPassword(otpCode, userName) {
  const body = `
    <p>Hi <strong>${userName}</strong>,</p>
    <p>Your OTP code for password reset is: <b style="font-size: 24px;">${otpCode}</b></p>
    <p>This code will expire in 15 minutes.</p>
    <p>If you did not request a password reset, please ignore this email.</p>
  `;
  return {
    subject: "Password Reset for Your Online Auction Account",
    html: emailShell("#6c757d 0%, #495057 100%", "🔒 Password Reset", body),
  };
}

// --- AUCTION TEMPLATES ---

/**
 * Template thông báo người thắng đấu giá
 */
export function auctionWinner(productName, price, winnerName, productUrl) {
  const formattedPrice = new Intl.NumberFormat("en-US").format(price);
  const body = `
    <p>Dear <strong>${winnerName}</strong>,</p>
    <p>Congratulations! You have won the auction for:</p>
    <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #28a745;">
      <h3 style="margin: 0 0 10px 0; color: #333;">${productName}</h3>
      <p style="font-size: 24px; color: #28a745; margin: 0; font-weight: bold;">
        ${formattedPrice} VND
      </p>
    </div>
    <p>Please complete your payment to finalize the purchase.</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${productUrl}"
        style="display: inline-block; background: linear-gradient(135deg, #28a745 0%, #218838 100%);
               color: white; padding: 15px 40px; text-decoration: none; border-radius: 5px;
               font-weight: bold; font-size: 16px;">
        Complete Payment
      </a>
    </div>
    <p style="color: #666; font-size: 14px;">Please complete payment within 3 days to avoid order cancellation.</p>
  `;
  return {
    subject: `🎉 Congratulations! You won the auction: ${productName}`,
    html: emailShell("#667eea 0%, #764ba2 100%", "🎉 You Won!", body),
  };
}

/**
 * Template thông báo người bán – có người thắng
 */
export function auctionSellerWithWinner(
  productName,
  price,
  winnerName,
  sellerName,
  productUrl,
) {
  const formattedPrice = new Intl.NumberFormat("en-US").format(price);
  const body = `
    <p>Dear <strong>${sellerName}</strong>,</p>
    <p>Your auction has ended with a winner!</p>
    <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #72AEC8;">
      <h3 style="margin: 0 0 10px 0; color: #333;">${productName}</h3>
      <p style="margin: 5px 0;"><strong>Winner:</strong> ${winnerName}</p>
      <p style="font-size: 24px; color: #72AEC8; margin: 10px 0 0 0; font-weight: bold;">
        ${formattedPrice} VND
      </p>
    </div>
    <p>The winner has been notified to complete payment. You will receive another notification once payment is confirmed.</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${productUrl}"
        style="display: inline-block; background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%);
               color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
        View Product
      </a>
    </div>
  `;
  return {
    subject: `🔔 Auction Ended: ${productName} - Winner Found!`,
    html: emailShell("#72AEC8 0%, #5a9ab8 100%", "Auction Ended", body),
  };
}

/**
 * Template thông báo người bán – không có người đấu giá
 */
export function auctionSellerNoWinner(productName, sellerName) {
  const createAuctionUrl = `${BASE_URL}/seller/add`;
  const body = `
    <p>Dear <strong>${sellerName}</strong>,</p>
    <p>Unfortunately, your auction has ended without any bidders.</p>
    <div style="background-color: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #6c757d;">
      <h3 style="margin: 0 0 10px 0; color: #333;">${productName}</h3>
      <p style="color: #6c757d; margin: 0;">No bids received</p>
    </div>
    <p>You can relist this product or create a new auction with adjusted pricing.</p>
    <div style="text-align: center; margin: 30px 0;">
      <a href="${createAuctionUrl}"
        style="display: inline-block; background: linear-gradient(135deg, #72AEC8 0%, #5a9ab8 100%);
               color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">
        Create New Auction
      </a>
    </div>
  `;
  return {
    subject: `⏰ Auction Ended: ${productName} - No Bidders`,
    html: emailShell("#6c757d 0%, #495057 100%", "Auction Ended", body),
  };
}
