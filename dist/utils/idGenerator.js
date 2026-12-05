"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateBusinessCode = generateBusinessCode;
exports.generateSecureToken = generateSecureToken;
const crypto_1 = __importDefault(require("crypto"));
/**
 * Generates a readable, unique business code like LD-2026-481290
 */
function generateBusinessCode(prefix) {
    const year = new Date().getFullYear();
    const random = crypto_1.default.randomInt(100000, 999999);
    return `${prefix}-${year}-${random}`;
}
/**
 * Generates an unguessable URL-safe token for public registration and payment proof links.
 */
function generateSecureToken(bytes = 32) {
    return crypto_1.default.randomBytes(bytes).toString('hex');
}
//# sourceMappingURL=idGenerator.js.map