import qrcode from 'qrcode-generator';

/** The white edge that scanners need, in squares. */
const EDGE = 4;

/** A QR code drawn in the browser, so the secret in it is sent nowhere. */
export function QrCode({ text, label }: Readonly<{ text: string; label: string }>) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      if (code.isDark(row, column)) path += `M${column + EDGE} ${row + EDGE}h1v1h-1z`;
    }
  }
  const size = count + 2 * EDGE;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-60 max-w-full self-center bg-white"
    >
      <path d={path} fill="#000000" />
    </svg>
  );
}
