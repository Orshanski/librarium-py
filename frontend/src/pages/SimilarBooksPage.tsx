import { useState, useEffect } from "react";
import { useParams, useLocation, Link } from "react-router-dom";

import PageHeader from "../components/page-header";
import BookCard from "../components/book-card";
import BookGrid from "../components/book-grid";
import { SimilarBook } from "../components/similar-books.types";
import { toChipRating } from "../components/book-card-tokens";
import { useBookCardWidth } from "../components/use-book-card-width";
import type { BookContextOrigin } from "../components/breadcrumb-origin";
import { readOriginFromState } from "../components/breadcrumb-origin";
import { colors, fonts } from "../theme";
import { useIsMobile } from "../responsive";
import { getBook } from "../api/endpoints/books";
import { fullCoverUrl } from "../api/endpoints/covers";
import { getSimilar } from "../api/endpoints/similar";
import { loadById } from "@/cache";
import { failureText } from "@/api/error-reason";
import { NotFoundError, UpstreamError } from "@/api/errors";
import type { BookDetail } from "../types";

const EXTERNAL_SOURCE_LABEL_LITRES = "litres.ru";

export default function SimilarBooksPage() {
  const { id } = useParams();
  const location = useLocation();
  const isMobile = useIsMobile();
  const cardWidth = useBookCardWidth();
  const [book, setBook] = useState<BookDetail | null>(null);
  const [similar, setSimilar] = useState<SimilarBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(undefined);

  useEffect(() => {
    const controller = new AbortController();

    const bookId = Number(id);

    loadById(bookId, () => Promise.all([
      getBook(bookId, controller.signal),
      getSimilar(bookId, controller.signal),
    ]), "Книга не найдена")
      .then(([bookData, similarData]) => {
        if (controller.signal.aborted) return;
        setBook(bookData.book);
        setSimilar(similarData.books);
        if (similarData.error === "service_unavailable") {
          setError(new UpstreamError(502, "Сервис Litres недоступен"));
        }
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        if (!(err instanceof NotFoundError)) {
          console.warn("Failed to load similar books:", err);
        }
        setError(err);
        setLoading(false);
      });

    return () => { controller.abort(); };
  }, [id]);

  const origin = readOriginFromState(location.state);
  const stateOrigin: BookContextOrigin | undefined =
    origin?.type === "book" ? origin : undefined;

  const crumbLabel = stateOrigin?.label ?? book?.title ?? "Книга";
  const crumbHref = stateOrigin?.url ?? `/book/${id}`;

  return (
    <>
      <PageHeader
        title="Похожие книги"
        breadcrumb={{ label: crumbLabel, href: crumbHref }}
      />

      {book && (
        <div
          style={{
            display: "flex",
            gap: isMobile ? 12 : 20,
            alignItems: "flex-start",
            marginBottom: isMobile ? 20 : 32,
            paddingBottom: isMobile ? 16 : 28,
            borderBottom: `1px solid ${colors.border}`,
          }}
        >
          {book.coverPath && (
            <img
              src={fullCoverUrl(book.coverPath) ?? undefined}
              alt={book.title}
              style={{
                width: isMobile ? 56 : 80,
                borderRadius: 4,
                border: "1px solid rgba(255,255,255,0.12)",
                flexShrink: 0,
              }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <h1
              style={{
                fontFamily: fonts.display,
                fontSize: isMobile ? 20 : 26,
                fontWeight: 600,
                lineHeight: 1.2,
                marginBottom: 4,
              }}
            >
              Похожие книги
            </h1>
            <div style={{ fontSize: isMobile ? 12 : 14, color: colors.textSecondary, marginBottom: 12 }}>
              по книге{" "}
              <Link to={`/book/${id}`} style={{ color: colors.text, textDecoration: "none", fontWeight: 500 }}>
                {book.title}
              </Link>
              {book.authors && book.authors.length > 0 && (
                <span> — {book.authors.map((a) => a.name).join(", ")}</span>
              )}
            </div>
            <div style={{ fontSize: isMobile ? 11 : 14, color: colors.textDim, lineHeight: 1.5 }}>
              Подборка на основе рекомендаций Litres. По клику откроется страница книги на litres.ru
            </div>
            <div style={{ fontSize: isMobile ? 10 : 11, color: colors.textDim, opacity: 0.6, marginTop: 8 }}>
              Данные: litres.ru
            </div>
          </div>
        </div>
      )}

      {loading && (
        <div style={{ textAlign: "center", padding: "60px 0", color: colors.textDim }}>
          <div
            style={{
              width: 32,
              height: 32,
              border: `3px solid ${colors.border}`,
              borderTopColor: colors.accent,
              borderRadius: "50%",
              animation: "spin 0.8s linear infinite",
              margin: "0 auto 16px",
            }}
          />
          Ищем похожие книги на Litres...
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      {!loading && error !== undefined && (
        <div style={{ textAlign: "center", padding: "48px 0", color: colors.textDim, fontSize: 14 }}>
          {failureText("Не удалось загрузить рекомендации", error)}
          <br />
          <button
            onClick={() => globalThis.location.reload()}
            style={{
              marginTop: 12,
              padding: "8px 20px",
              border: `1px solid ${colors.border}`,
              borderRadius: 6,
              background: "transparent",
              color: colors.textSecondary,
              fontSize: 13,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Попробовать снова
          </button>
        </div>
      )}

      {!loading && error === undefined && similar.length === 0 && (
        <div style={{ textAlign: "center", padding: "60px 0", color: colors.textDim, fontSize: 14 }}>
          <div style={{ fontSize: 40, marginBottom: 12, opacity: 0.4 }}>📚</div>
          Похожих книг не найдено на Litres
        </div>
      )}

      {!loading && error === undefined && similar.length > 0 && (
        <BookGrid>
          {similar.map((b) => (
            <BookCard
              key={b.litresUrl}
              src={b.coverUrl}
              alt={b.title}
              width={cardWidth}
              title={b.title}
              authors={[b.authors]}
              rating={toChipRating(b.rating)}
              externalSourceLabel={EXTERNAL_SOURCE_LABEL_LITRES}
              href={b.litresUrl}
              external
            />
          ))}
        </BookGrid>
      )}
    </>
  );
}
