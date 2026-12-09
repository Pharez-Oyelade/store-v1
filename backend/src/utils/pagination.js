/**
 * Safe, bounded pagination & sort parser to prevent limit=0 dumps,
 * negative skip crashes, NaN propagation, and unindexed sort injection.
 */

export function parsePagination(
  query = {},
  {
    defaultPage = 1,
    defaultLimit = 20,
    maxLimit = 100,
    allowedSorts = null,
    defaultSort = "-createdAt",
  } = {}
) {
  const rawPage = Number.parseInt(String(query.page ?? defaultPage), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? defaultLimit), 10);

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : defaultPage;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(rawLimit, maxLimit)
      : defaultLimit;
  const skip = (page - 1) * limit;

  let sort = defaultSort;
  if (typeof query.sort === "string" && query.sort.trim()) {
    const requested = query.sort.trim();
    if (!allowedSorts || allowedSorts.includes(requested)) {
      sort = requested;
    }
  }

  return { page, limit, skip, sort };
}

export function buildPaginationMeta(total, page, limit) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const totalPages = Math.max(1, Math.ceil(safeTotal / limit));
  return {
    total: safeTotal,
    page,
    limit,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}
