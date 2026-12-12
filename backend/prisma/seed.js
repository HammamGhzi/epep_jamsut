const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const prisma = new PrismaClient();

/**
 * Daftar admin yang akan di-seed.
 * Password diambil dari environment variables — JANGAN tulis password langsung di sini.
 *
 * Set env sebelum menjalankan seed:
 *   ADMIN_PASSWORD_HAMMAM=password_hammam
 *   ADMIN_PASSWORD_ZAIM=password_zaim
 *   ADMIN_PASSWORD_YUSUF=password_yusuf
 *
 * Lalu jalankan: npm run db:seed
 */
function getAdmins() {
  const daftar = [
    { username: 'hammam', envKey: 'ADMIN_PASSWORD_HAMMAM' },
    { username: 'zaim',   envKey: 'ADMIN_PASSWORD_ZAIM'   },
    { username: 'yusuf',  envKey: 'ADMIN_PASSWORD_YUSUF'  },
  ];

  const missing = daftar.filter((a) => !process.env[a.envKey]);
  if (missing.length > 0) {
    throw new Error(
      'Env variable berikut wajib diisi sebelum seed:\n' +
      missing.map((a) => `  ${a.envKey}`).join('\n') +
      '\n\nRepo ini public — jangan pernah tulis password langsung di kode.'
    );
  }

  return daftar.map((a) => ({
    username: a.username,
    password: process.env[a.envKey],
  }));
}

async function main() {
  const admins = getAdmins();

  // Hapus admin lama yang tidak ada di daftar
  const keepUsernames = admins.map((a) => a.username);
  const deleted = await prisma.admin.deleteMany({
    where: { username: { notIn: keepUsernames } },
  });
  if (deleted.count > 0) {
    console.log(`🗑️  Hapus ${deleted.count} admin lama yang tidak ada di daftar.`);
  }

  // Upsert setiap admin
  for (const { username, password } of admins) {
    const hashed = await bcrypt.hash(password, 12);

    const admin = await prisma.admin.upsert({
      where:  { username },
      update: { password: hashed },
      create: { username, password: hashed },
    });

    console.log(`✅ Admin seeded: ${admin.username}`);
  }
}

main()
  .catch((e) => {
    console.error(`❌ ${e.message}`);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
