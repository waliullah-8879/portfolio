import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import pg from 'pg'

dotenv.config()

const { Pool } = pg

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL
})

export const createId = () => randomUUID()

export async function initializeDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'admin'
        );

        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT,
            technologies JSONB NOT NULL DEFAULT '[]'::jsonb,
            category JSONB NOT NULL DEFAULT '[]'::jsonb,
            github TEXT,
            live TEXT,
            image TEXT,
            featured BOOLEAN NOT NULL DEFAULT FALSE,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS certificates (
            id TEXT PRIMARY KEY,
            name TEXT,
            title TEXT,
            issuer TEXT,
            date TEXT,
            image TEXT,
            pdf TEXT,
            "badgeLink" TEXT,
            link TEXT,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS internships (
            id TEXT PRIMARY KEY,
            company TEXT,
            role TEXT,
            "startDate" TEXT,
            "endDate" TEXT,
            description TEXT,
            image TEXT,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS skills (
            id TEXT PRIMARY KEY,
            name TEXT,
            icon TEXT,
            category TEXT,
            level INTEGER,
            technologies JSONB NOT NULL DEFAULT '[]'::jsonb,
            items JSONB NOT NULL DEFAULT '[]'::jsonb,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS languages (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            proficiency TEXT,
            level INTEGER,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS overview (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            name TEXT,
            title TEXT,
            bio TEXT,
            tagline TEXT,
            "heroTitle" TEXT,
            "heroSubtitle" TEXT,
            "aboutMeText" TEXT,
            "aboutMe1" TEXT,
            "aboutMe2" TEXT,
            email TEXT,
            phone TEXT,
            location TEXT,
            "resumeUrl" TEXT,
            "cvUrl" TEXT,
            "profileImage" TEXT,
            "toolsUsed" JSONB NOT NULL DEFAULT '[]'::jsonb,
            "socialLinks" JSONB NOT NULL DEFAULT '{}'::jsonb
        );

        ALTER TABLE overview ADD COLUMN IF NOT EXISTS phone TEXT;
        ALTER TABLE overview ADD COLUMN IF NOT EXISTS "profileImage" TEXT;

        CREATE TABLE IF NOT EXISTS contact_messages (
            id TEXT PRIMARY KEY,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT,
            phone_consent BOOLEAN NOT NULL DEFAULT FALSE,
            message TEXT NOT NULL,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            "readAt" TIMESTAMPTZ
        );

        ALTER TABLE contact_messages
            ADD COLUMN IF NOT EXISTS phone_consent BOOLEAN NOT NULL DEFAULT FALSE;
    `)
}

export function toApiRecord(row) {
    if (!row) return null
    const { id, ...record } = row
    return { _id: id, ...record }
}
