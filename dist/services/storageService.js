"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageService = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const env_1 = require("../config/env");
function ensureDir(dirPath) {
    if (!fs_1.default.existsSync(dirPath)) {
        fs_1.default.mkdirSync(dirPath, { recursive: true });
    }
}
exports.storageService = {
    init() {
        ensureDir(path_1.default.resolve(env_1.env.uploadDir));
        ensureDir(path_1.default.resolve(env_1.env.uploadDir, 'photos'));
        ensureDir(path_1.default.resolve(env_1.env.uploadDir, 'payments'));
        ensureDir(path_1.default.resolve(env_1.env.uploadDir, 'branding'));
        ensureDir(path_1.default.resolve(env_1.env.pdfDir));
        ensureDir(path_1.default.resolve(env_1.env.pdfDir, 'offer-letters'));
        ensureDir(path_1.default.resolve(env_1.env.pdfDir, 'certificates'));
    },
    saveBuffer(subDir, originalName, buffer) {
        const ext = path_1.default.extname(originalName).toLowerCase() || '.bin';
        const filename = `${Date.now()}-${crypto_1.default.randomBytes(8).toString('hex')}${ext}`;
        const baseDir = subDir.startsWith('pdf:')
            ? path_1.default.resolve(env_1.env.pdfDir, subDir.replace('pdf:', ''))
            : path_1.default.resolve(env_1.env.uploadDir, subDir);
        ensureDir(baseDir);
        const absolutePath = path_1.default.join(baseDir, filename);
        fs_1.default.writeFileSync(absolutePath, buffer);
        const rootType = subDir.startsWith('pdf:') ? 'pdfs' : 'uploads';
        const cleanSub = subDir.replace('pdf:', '');
        const relativePath = `/storage/${rootType}/${cleanSub}/${filename}`;
        return { relativePath, absolutePath, filename };
    },
    resolveAbsolutePath(relativePath) {
        const clean = relativePath.replace(/^\/storage\//, '');
        return path_1.default.resolve('./storage', clean);
    },
    exists(relativePath) {
        try {
            return fs_1.default.existsSync(this.resolveAbsolutePath(relativePath));
        }
        catch {
            return false;
        }
    },
};
//# sourceMappingURL=storageService.js.map