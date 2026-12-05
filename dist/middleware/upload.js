"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.imageUpload = void 0;
const multer_1 = __importDefault(require("multer"));
const env_1 = require("../config/env");
const errors_1 = require("../utils/errors");
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
exports.imageUpload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: {
        fileSize: env_1.env.maxFileSizeMb * 1024 * 1024,
        files: 1,
    },
    fileFilter: (_req, file, cb) => {
        if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
            return cb(new errors_1.AppError('Only JPG, PNG, and WEBP images are allowed', 400, 'INVALID_FILE_TYPE'));
        }
        cb(null, true);
    },
});
//# sourceMappingURL=upload.js.map