import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL || 'postgresql://playclub_app@localhost:5432/playclub_db?schema=public' });
export const prisma = new PrismaClient({ adapter });
