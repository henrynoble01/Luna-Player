/** Keep the extension visible when a long filename needs an ellipsis. */
export function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  return (
    <span className="flex min-w-0 max-w-full" title={name}>
      <span className="truncate">{hasExtension ? name.slice(0, dot) : name}</span>
      {hasExtension && <span className="shrink-0">{name.slice(dot)}</span>}
    </span>
  );
}
