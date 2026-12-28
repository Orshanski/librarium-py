const MEGABYTE = 1048576;

export function formatSize(bytes: number): string {
  if (bytes >= MEGABYTE) return (bytes / MEGABYTE).toFixed(1) + " МБ";
  return Math.round(bytes / 1024) + " КБ";
}
