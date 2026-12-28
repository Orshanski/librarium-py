import { colors } from "../theme";

/** Книга без обложки: её название на месте картинки. */
export default function NoCover({ title }: Readonly<{ title: string }>) {
  return (
    <div style={{
      height: "100%", boxSizing: "border-box", padding: 12, overflow: "hidden", overflowWrap: "anywhere",
      display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center",
      fontSize: 13, lineHeight: 1.35, color: colors.textDim,
    }}>
      {title}
    </div>
  );
}
