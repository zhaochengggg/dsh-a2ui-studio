import React from 'react';
const paths: Record<string, string> = {
  refresh: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1',
  close: 'm6 6 12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  back: 'm14 6-6 6 6 6',
  info: 'M12 11v6m0-10v1M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20',
  check: 'm5 12 4 4L19 6',
  warning: 'M12 8v5m0 3v1M12 2 1 21h22Z',
  play: 'm7 3 14 9-14 9Z',
  stop: 'M5 5h14v14H5Z',
};

export function Icon({
  name = 'server',
  size = 16,
  label,
}: {
  name?: string;
  size?: number;
  label?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      {name === 'server' ? (
        <>
          <rect x="4" y="3" width="16" height="7" rx="2" />
          <rect x="4" y="14" width="16" height="7" rx="2" />
          <path d="M8 6.5h.01M8 17.5h.01M12 6.5h5M12 17.5h5" />
        </>
      ) : (
        <path d={paths[name === 'error' ? 'close' : name]} />
      )}
    </svg>
  );
}
// Opt-in primitives: host slots may contain controls owned by other plugins.
export function Button({ type = 'button', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} data-mgmt-button="" {...props} />;
}

export function IconButton({
  label,
  icon = 'refresh',
  busy = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon?: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      data-variant="borderless"
      data-mgmt-icon-button=""
      title={label}
      aria-label={label}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <Icon name={icon} />
    </Button>
  );
}
