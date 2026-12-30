import multer from "multer";
import { Readable } from "stream";
import cloudinary from "../config/cloudinary.js";

const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/jpg"]);

/**
 * Inspect buffer magic bytes to verify genuine JPEG, PNG, or WebP images
 * (defeats spoofed Content-Type headers).
 */
export function isValidImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  return false;
}

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIMES.has(file.mimetype)) {
    cb(null, true);
  } else {
    const err = new Error("Only JPEG, PNG, and WebP images are allowed");
    err.statusCode = 400;
    cb(err, false);
  }
};

const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 8 * 1024 * 1024, // 8MB per file (protects container heap)
    files: 5,
  },
});

/**
 * Uploads a single validated image buffer to Cloudinary.
 */
export async function uploadToCloudinary(buffer, timeoutMs = 45000) {
  if (!isValidImageBuffer(buffer)) {
    const err = new Error("Invalid or corrupted image file. Only JPEG, PNG, and WebP are supported.");
    err.statusCode = 400;
    throw err;
  }

  return new Promise((resolve, reject) => {
    let isSettled = false;

    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "vendra/products",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
        timeout: timeoutMs,
        transformation: [
          {
            width: 1200,
            height: 1200,
            crop: "limit",
            quality: "auto:good",
          },
        ],
      },
      (error, result) => {
        clearTimeout(timer);
        if (isSettled) return;
        isSettled = true;
        if (error) return reject(error);
        resolve(result);
      }
    );

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        stream.destroy();
        reject(new Error("Image upload to Cloudinary timed out after 45 seconds"));
      }
    }, timeoutMs);

    Readable.from(buffer).pipe(stream);
  });
}

export const uploadSingle = upload.single("image");
export const uploadMultiple = upload.array("images", 5);
