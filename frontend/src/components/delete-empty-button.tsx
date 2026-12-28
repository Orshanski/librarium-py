import { useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../auth";
import { useIsMobile } from "../responsive";
import { buttonLook } from "../theme";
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
  const empty = records.filter((record) => record.bookCount === 0);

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
            height: 28, padding: "0 12px", fontSize: 13, fontFamily: "inherit",
            borderRadius: 16, whiteSpace: "nowrap", cursor: deleting ? "default" : "pointer",
          }}
        >
          Удалить пустые ({empty.length})
        </button>
      )}
      {/* Шапка создаёт свой слой ниже боковой панели: окно внутри неё не накрыло бы панель. */}
      {shown && createPortal(
        <ConfirmDialog
          message={`Удалить ${whom} без книг: ${shown.length}? Это действие необратимо.`}
          items={shown}
          onConfirm={() => handleConfirm(shown)}
          onCancel={() => setShown(null)}
        />,
        document.body,
      )}
    </>
  );
}
