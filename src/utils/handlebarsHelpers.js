import expressHandlebarsSections from "express-handlebars-sections";

// Tách logic tính thời gian và format thành 2 hàm private riêng biệt

// (1) Chỉ tính toán — trả về object các đơn vị thời gian, hoặc null nếu đã kết thúc
function _getTimeDiff(date) {
  const diff = new Date(date) - new Date();
  if (diff <= 0) return null;
  return {
    total: diff,
    days: Math.floor(diff / 86400000),
    hours: Math.floor((diff % 86400000) / 3600000),
    minutes: Math.floor((diff % 3600000) / 60000),
    seconds: Math.floor((diff % 60000) / 1000),
  };
}

// (2) Chỉ format output — nhận kết quả từ _getTimeDiff và ngày kết thúc
function _formatTimeDiff(td, endDate) {
  if (!td) return "Auction Ended";
  if (td.days > 3) return `Ends: ${endDate.toLocaleString("vi-VN")}`;
  if (td.days >= 1) return `${td.days} days left`;
  if (td.hours >= 1) return `${td.hours} hours left`;
  if (td.minutes >= 1) return `${td.minutes} minutes left`;
  return `${td.seconds} seconds left`;
}

export const helpers = {
  section: expressHandlebarsSections(),
  eq(a, b) {
    return a === b;
  },
  add(a, b) {
    return a + b;
  },
  format_number(price) {
    return new Intl.NumberFormat("en-US").format(price);
  },
  // Logic che tên được thực hiện duy nhất tại PostgreSQL function mask_name_alternating()
  // (db/mask-name.sql) và trả về qua alias bidder_name trong các model query.
  truncate(str, len) {
    if (!str) return "";
    if (str.length <= len) return str;
    return str.substring(0, len) + "...";
  },
  format_date(date) {
    if (!date) return "";
    const d = new Date(date);
    if (isNaN(d.getTime())) return "";

    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");

    const hour = String(d.getHours()).padStart(2, "0");
    const minute = String(d.getMinutes()).padStart(2, "0");
    const second = String(d.getSeconds()).padStart(2, "0");

    return `${hour}:${minute}:${second} ${day}/${month}/${year}`;
  },
  format_only_date(date) {
    if (!date) return "";
    const d = new Date(date);
    if (isNaN(d.getTime())) return "";

    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");

    return `${day}/${month}/${year}`;
  },
  format_only_time(time) {
    if (!time) return "";
    const d = new Date(time);
    if (isNaN(d.getTime())) return "";

    const hour = String(d.getHours()).padStart(2, "0");
    const minute = String(d.getMinutes()).padStart(2, "0");
    const second = String(d.getSeconds()).padStart(2, "0");

    return `${hour}:${minute}:${second}`;
  },
  format_date_input: function (date) {
    if (!date) return "";
    const d = new Date(date);
    if (isNaN(d.getTime())) return "";
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  },
  time_remaining(date) {
    const now = new Date();
    const end = new Date(date);
    const diff = end - now;
    if (diff <= 0) return "00:00:00";
    const hours = String(Math.floor(diff / (1000 * 60 * 60))).padStart(2, "0");
    const minutes = String(
      Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    ).padStart(2, "0");
    const seconds = String(Math.floor((diff % (1000 * 60)) / 1000)).padStart(
      2,
      "0",
    );
    return `${hours}:${minutes}:${seconds}`;
  },
  format_time_remaining(date) {
    // Đã tách logic tính (_getTimeDiff) và format (_formatTimeDiff) ra ngoài
    const end = new Date(date);
    return _formatTimeDiff(_getTimeDiff(date), end);
  },
  should_show_relative_time(date) {
    const now = new Date();
    const end = new Date(date);
    const diff = end - now;

    if (diff <= 0) return true;

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    return days <= 3;
  },
  getPaginationRange(currentPage, totalPages) {
    const range = [];
    const maxVisible = 4;
    if (totalPages <= maxVisible) {
      for (let i = 1; i <= totalPages; i++)
        range.push({ number: i, type: "number" });
    } else {
      range.push({ number: 1, type: "number" });
      let start = Math.max(2, currentPage - 1);
      let end = Math.min(totalPages - 1, currentPage + 1);
      if (start > 2) range.push({ type: "ellipsis" });
      for (let i = start; i <= end; i++)
        range.push({ number: i, type: "number" });
      if (end < totalPages - 1) range.push({ type: "ellipsis" });
      range.push({ number: totalPages, type: "number" });
    }
    return range;
  },
  and(...args) {
    return args.slice(0, -1).every(Boolean);
  },
  or(...args) {
    return args.slice(0, -1).some(Boolean);
  },
  gt(a, b) {
    return a > b;
  },
  gte(a, b) {
    return a >= b;
  }, // [FIX SRP-2] Chỉ định nghĩa 1 lần (đã xóa bản trùng)
  lt(a, b) {
    return a < b;
  },
  ne(a, b) {
    return a !== b;
  },
  lte(a, b) {
    return a <= b;
  }, // [FIX SRP-2] Chỉ định nghĩa 1 lần (đã xóa bản trùng)
  subtract(a, b) {
    return a - b;
  },
  multiply(a, b) {
    return a * b;
  },
  replace(str, search, replaceWith) {
    if (!str) return "";
    return str.replace(new RegExp(search, "g"), replaceWith);
  },
  range(start, end) {
    const result = [];
    for (let i = start; i < end; i++) {
      result.push(i);
    }
    return result;
  },
  round(value, decimals) {
    return Math.round(value * Math.pow(10, decimals)) / Math.pow(10, decimals);
  },
  length(arr) {
    return Array.isArray(arr) ? arr.length : 0;
  },
};
