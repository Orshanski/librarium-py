import { useState } from "react";
import { useAuth } from "../auth";
import { useIsMobile } from "../responsive";
import { buttonLook, headerButtonSize } from "../theme";
import { hasNoBooks } from "../utils/has-no-books";
import { failureText } from "../api/error-reason";
import { deleteEmptyAuthors } from "../api/endpoints/authors";
import { deleteEmptySeries } from "../api/endpoints/series";
import ConfirmDialog from "./confirm-dialog";

const KINDS = {
  author: { deleteEmpty: deleteEmptyAuthors, whom: "авторов" },
  series: { deleteEmpty: deleteEmptySeries, whom: "серии" },
};

interface ListedRecord {
  id: number;
  name: string;
  bookCount: number;
}

export default function DeleteEmptyButton({ kind, records }: Readonly<{
  kind: keyof typeof KINDS;
  /** Записи в том порядке, в каком их показывает страница. */
  records: ListedRecord[];
}>) {
  const { isAdmin } = useAuth();
  const isMobile = useIsMobile();
  // Снимок на момент нажатия: удаляется ровно то, что показано в окне.
  const [shown, setShown] = useState<ListedRecord[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (!isAdmin || isMobile) return null;

  const { deleteEmpty, whom } = KINDS[kind];
  const empty = records.filter((record) => hasNoBooks(record.bookCount));

  const handleConfirm = async (confirmed: ListedRecord[]) => {
    setShown(null);
    setDeleting(true);
    try {
      await deleteEmpty(confirmed.map((record) => record.id));
    } catch (err) {
      alert(failureText("Не удалось удалить", err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      {empty.length > 0 && (
        <button
          onClick={() => setShown(empty)}
          disabled={deleting}
          style={{
            ...buttonLook.unselected,
            ...headerButtonSize,
            cursor: deleting ? "default" : "pointer",
          }}
        >
          Удалить пустые ({empty.length})
        </button>
      )}
      {shown && (
        <ConfirmDialog
          message={`Удалить ${whom} без книг: ${shown.length}? Это действие необратимо.`}
          items={shown}
          onConfirm={() => handleConfirm(shown)}
          onCancel={() => setShown(null)}
        />
      )}
    </>
  );
}
