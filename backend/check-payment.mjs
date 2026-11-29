import { config } from 'dotenv';
config();
const { PrismaClient } = await import('@prisma/client');
const prisma = new PrismaClient();
const payments = await prisma.payment.findMany({ take: 5, orderBy: { createdAt: 'desc' } });
console.log(JSON.stringify(payments, null, 2));
await prisma.$disconnect();
