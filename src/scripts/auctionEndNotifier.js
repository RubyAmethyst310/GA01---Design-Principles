/**
 * Auction End Notifier
 * Script kiểm tra và gửi email thông báo khi đấu giá kết thúc.
 * Trách nhiệm duy nhất: điều phối luồng nghiệp vụ (fetch → notify → mark sent).
 * HTML email được tách hoàn toàn vào src/utils/emailTemplates.js.
 */

import * as productModel from "../models/product.model.js";
import { sendMail } from "../utils/mailer.js";
import {
  auctionWinner,
  auctionSellerWithWinner,
  auctionSellerNoWinner,
} from "../utils/emailTemplates.js";

/**
 * Kiểm tra các đấu giá kết thúc và gửi email thông báo
 */
export async function checkAndNotifyEndedAuctions() {
  try {
    const endedAuctions = await productModel.getNewlyEndedAuctions();

    if (endedAuctions.length === 0) {
      return;
    }

    console.log(`📧 Found ${endedAuctions.length} ended auctions to notify`);

    for (const auction of endedAuctions) {
      try {
        const productUrl = `${process.env.BASE_URL || "http://localhost:3005"}/products/detail?id=${auction.id}`;

        if (auction.highest_bidder_id) {
          // Gửi email cho người thắng
          if (auction.winner_email) {
            const winnerEmail = auctionWinner(
              auction.name,
              auction.current_price,
              auction.winner_name,
              productUrl,
            );
            await sendMail({ to: auction.winner_email, ...winnerEmail });
            console.log(
              `✅ Winner notification sent to ${auction.winner_email} for product #${auction.id}`,
            );
          }

          // Gửi email cho người bán – có người thắng
          if (auction.seller_email) {
            const sellerEmail = auctionSellerWithWinner(
              auction.name,
              auction.current_price,
              auction.winner_name,
              auction.seller_name,
              productUrl,
            );
            await sendMail({ to: auction.seller_email, ...sellerEmail });
            console.log(
              `✅ Seller notification sent to ${auction.seller_email} for product #${auction.id}`,
            );
          }
        } else {
          // Gửi email cho người bán – không có người đấu giá
          if (auction.seller_email) {
            const sellerEmail = auctionSellerNoWinner(
              auction.name,
              auction.seller_name,
            );
            await sendMail({ to: auction.seller_email, ...sellerEmail });
            console.log(
              `✅ Seller notification (no bidders) sent to ${auction.seller_email} for product #${auction.id}`,
            );
          }
        }

        // Đánh dấu đã gửi thông báo
        await productModel.markEndNotificationSent(auction.id);
      } catch (emailError) {
        console.error(
          `❌ Failed to send notification for product #${auction.id}:`,
          emailError,
        );
      }
    }
  } catch (error) {
    console.error("❌ Error checking ended auctions:", error);
  }
}

/**
 * Khởi chạy job định kỳ
 * @param {number} intervalSeconds - Khoảng thời gian giữa các lần kiểm tra (giây)
 */
export function startAuctionEndNotifier(intervalSeconds = 30) {
  console.log(
    `🚀 Auction End Notifier started (checking every ${intervalSeconds} second(s))`,
  );

  // Chạy ngay lần đầu
  checkAndNotifyEndedAuctions();

  // Sau đó chạy định kỳ
  setInterval(checkAndNotifyEndedAuctions, intervalSeconds * 1000);
}
