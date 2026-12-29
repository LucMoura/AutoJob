import type { Prisma, PrismaClient } from '@autojob/db';

export type DbClient = PrismaClient | Prisma.TransactionClient;

export async function resolveSingleProfile(db: DbClient) {
  const existing = await db.profile.findFirst({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (existing) return existing;
  return db.profile.create({
    data: {
      fullName: 'Perfil local',
      email: 'local@autojob.invalid',
    },
  });
}
