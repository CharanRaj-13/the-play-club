import 'dotenv/config';
import { app } from './app.js';
import { prisma } from './db.js';
import { startCleanupJob } from './cleanup.js';
import { validateProductionSecurityConfig } from './security.js';

validateProductionSecurityConfig();
const port = Number(process.env.PORT || 4000);
const server = app.listen(port, () => console.log(`The Play Club API listening on ${port}`));
startCleanupJob();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { server.close(); await prisma.$disconnect(); process.exit(0); });
