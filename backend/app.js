import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { initializeDatabase } from './db.js'
import portfolioRoutes from './routes/portfolioRoutes.js'

dotenv.config()

const app = express()
let databaseInitialization

export async function initializeAppDatabase() {
    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required. Configure your PostgreSQL connection before starting the API.')
    }
    if (!process.env.JWT_SECRET) {
        throw new Error('JWT_SECRET is required. Configure a strong secret before starting the API.')
    }

    if (!databaseInitialization) {
        databaseInitialization = initializeDatabase().catch(error => {
            databaseInitialization = undefined
            throw error
        })
    }

    return databaseInitialization
}

app.use(cors())
app.use(express.json())
app.use(async (req, res, next) => {
    try {
        await initializeAppDatabase()
        next()
    } catch (error) {
        console.error('Unable to initialize the portfolio database:', error.message)
        res.status(500).json({ message: 'Database initialization failed' })
    }
})

app.use('/api', portfolioRoutes)
app.use('/api/portfolio', portfolioRoutes)
app.get('/', (req, res) => res.json({ message: 'Portfolio API running' }))

export default app
