"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateBody = validateBody;
function validateBody(schema) {
    return (req, _res, next) => {
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
            return next(parsed.error);
        }
        req.body = parsed.data;
        next();
    };
}
//# sourceMappingURL=validate.js.map