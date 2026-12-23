import { prisma } from "../../lib/prisma";

export async function findPublishedUrls(urls: string[]): Promise<string[]> {
  const reports = await prisma.report.findMany({ where: { sourceUrl: { in: urls } }, select: { sourceUrl: true } });
  return reports.flatMap(({ sourceUrl }) => sourceUrl ?? []);
}
