interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

const ELLIPSIS = 'ellipsis' as const;

function getPaginationItems(currentPage: number, totalPages: number) {
  const delta = 1;
  const items: Array<number | typeof ELLIPSIS> = [];

  for (let page = 1; page <= totalPages; page += 1) {
    if (
      page === 1 ||
      page === totalPages ||
      (page >= currentPage - delta && page <= currentPage + delta)
    ) {
      items.push(page);
    } else if (items[items.length - 1] !== ELLIPSIS) {
      items.push(ELLIPSIS);
    }
  }

  return items;
}

export function Pagination({ currentPage, totalPages, onPageChange }: PaginationProps) {
  if (totalPages <= 1) return null;

  const safeCurrentPage = Math.min(Math.max(currentPage, 1), totalPages);
  const items = getPaginationItems(safeCurrentPage, totalPages);

  return (
    <nav
      aria-label="Audit log pagination"
      className="flex flex-nowrap items-center justify-center gap-1.5 overflow-hidden border-t border-rule px-3 py-4 sm:gap-2 sm:px-5"
    >
      <button
        type="button"
        onClick={() => onPageChange(Math.max(1, safeCurrentPage - 1))}
        disabled={safeCurrentPage === 1}
        className="h-8 shrink-0 border border-rule bg-paper px-2 font-data text-[10px] uppercase tracking-[0.16em] text-ink transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:px-3"
      >
        Prev
      </button>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-1 overflow-hidden">
        {items.map((item, index) =>
          item === ELLIPSIS ? (
            <span
              key={`ellipsis-${index}`}
              aria-hidden="true"
              className="flex h-8 w-7 shrink-0 items-center justify-center font-data text-[10px] text-muted sm:h-9 sm:w-9"
            >
              ...
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item)}
              aria-current={item === safeCurrentPage ? 'page' : undefined}
              className={`h-8 w-7 shrink-0 font-data text-[10px] tabular-nums transition-colors sm:h-9 sm:w-9 ${
                item === safeCurrentPage
                  ? 'bg-ink text-white'
                  : 'border border-rule bg-paper text-ink hover:bg-zinc-50'
              }`}
            >
              {item}
            </button>
          ),
        )}
      </div>

      <button
        type="button"
        onClick={() => onPageChange(Math.min(totalPages, safeCurrentPage + 1))}
        disabled={safeCurrentPage === totalPages}
        className="h-8 shrink-0 border border-rule bg-paper px-2 font-data text-[10px] uppercase tracking-[0.16em] text-ink transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 sm:h-9 sm:px-3"
      >
        Next
      </button>

      <span className="hidden shrink-0 font-data text-[10px] uppercase tracking-[0.12em] text-muted sm:inline">
        Page {safeCurrentPage} of {totalPages}
      </span>
    </nav>
  );
}
