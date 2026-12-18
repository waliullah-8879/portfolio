import jwt from 'jsonwebtoken'

export function authMiddleware(req, res, next) {
    const authorization = req.headers.authorization
    const token = authorization?.startsWith('Bearer ')
        ? authorization.slice(7)
        : authorization
    if (!token) return res.status(401).json({ message: 'No token provided' })
    try {
        if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured')
        req.user = jwt.verify(token, process.env.JWT_SECRET)
        next()
    } catch {
        res.status(401).json({ message: 'Invalid token' })
    }
}
