import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { fullCoverUrl } from "../api/endpoints/covers";
import { useIsMobile } from "../responsive";
import { colors, fonts } from "../theme";
import type { Book } from "../types";

/** Шапка страницы, сделанной по одной книге: обложка, если она есть, заголовок и ссылка на книгу. */
export default function BookContextHeader({ title, book, note, children }: Readonly<{
  title: string;
  book: Pick<Book, "id" | "title" | "authors" | "coverPath">;
  note: string;
  children?: ReactNode;
}>) {
  const isMobile = useIsMobile();
  const coverUrl = fullCoverUrl(book.coverPath);

  return (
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
      {coverUrl && (
        <img
          src={coverUrl}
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
          {title}
        </h1>
        <div style={{ fontSize: isMobile ? 12 : 14, color: colors.textSecondary, marginBottom: 12 }}>
          по книге{" "}
          <Link to={`/book/${book.id}`} style={{ color: colors.text, textDecoration: "none", fontWeight: 500 }}>
            {book.title}
          </Link>
          {book.authors && book.authors.length > 0 && (
            <span> — {book.authors.map((a) => a.name).join(", ")}</span>
          )}
        </div>
        <div style={{ fontSize: isMobile ? 11 : 14, color: colors.textDim, lineHeight: 1.5 }}>
          {note}
        </div>
        {children}
      </div>
    </div>
  );
}
