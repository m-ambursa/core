// Small monochrome stroke icons, drawn on a 16px grid.
// The drawings, by name.
const P: Record<string, string> = {
  command:
    'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.5v4M8 10.5v4M1.5 8h4M10.5 8h4',
  dashboard: 'M2 2h5v6H2zM9 2h5v3H9zM9 7h5v7H9zM2 10h5v4H2z',
  clients:
    'M5.5 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1 14c0-2.5 2-4.5 4.5-4.5S10 11.5 10 14M11 2.5a2.5 2.5 0 0 1 0 4.5M12.5 9.7c1.5.6 2.5 2.2 2.5 4.3',
  projects: 'M2 4h12v9H2zM6 4V2h4v2M2 8h12',
  quote: 'M4 1.5h6l3 3v10H4zM10 1.5v3h3M6 8h5M6 11h5',
  invoice: 'M3 1.5h10v13l-2-1.2-2 1.2-2-1.2-2 1.2-2-1.2zM6 5h4M6 8h4M6 11h2',
  payments: 'M1.5 4h13v8h-13zM1.5 7h13M4 10h3',
  transactions: 'M2 5h10l-2.5-2.5M14 11H4l2.5 2.5',
  expenses: 'M8 1.5v13M11 4.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2',
  accounting: 'M2 2h12v12H2zM2 6h12M6 6v8M10 6v8',
  reconcile: 'M2 5.5h7M2 10.5h7M11 3l2.5 2.5L11 8M11 8l2.5 2.5L11 13',
  reports: 'M2 14h12M4 11V7M7 11V3M10 11V6M13 11V9',
  team: 'M8 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 14c0-2.8 2.2-5 5-5s5 2.2 5 5',
  approvals: 'M3 8.5l3 3 7-7M2 14h12',
  settings:
    'M8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M3 13l1.4-1.4M11.6 4.4L13 3',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM11 11l3.5 3.5',
  bell: 'M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14h3',
  plus: 'M8 3v10M3 8h10',
  x: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  check: 'M3 8.5l3 3 7-7',
  copy: 'M5 5h8v9H5zM3 11V2h8',
  download: 'M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11',
  external: 'M9 2h5v5M14 2L7.5 8.5M12 9.5V14H2V4h4.5',
  alert: 'M8 2l6.5 12h-13zM8 6.5v3.5M8 12v.5',
  lock: 'M3.5 7h9v7h-9zM5.5 7V5a2.5 2.5 0 0 1 5 0v2',
  unlock: 'M3.5 7h9v7h-9zM5.5 7V5a2.5 2.5 0 0 1 4.9-.7',
  upload: 'M8 11V3M4.5 6.5L8 3l3.5 3.5M2.5 13.5h11',
  file: 'M4 1.5h5.5L12 4v10.5H4zM9.5 1.5V4H12',
  arrowRight: 'M3 8h10M9 4l4 4-4 4',
  card: 'M1.5 3.5h13v9h-13zM1.5 6.5h13M4 10h2',
  bank: 'M2 6l6-3.5L14 6M3 6v6M6.3 6v6M9.7 6v6M13 6v6M2 13.5h12',
  menu: 'M2 4h12M2 8h12M2 12h12',
  eye: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  eyeOff:
    'M2 2l12 12M6.6 6.6a2 2 0 0 0 2.8 2.8M4.2 4.7C2.5 5.9 1.5 8 1.5 8S4 12.5 8 12.5c1.3 0 2.4-.4 3.4-1M7 3.6c.3 0 .7-.1 1-.1 4 0 6.5 4.5 6.5 4.5s-.6 1.1-1.7 2.3',
  chevron: 'M6 3.5l4.5 4.5L6 12.5',
  panel: 'M2 2.5h12v11H2zM6 2.5v11',
  box: 'M8 1.5l6 3v7l-6 3-6-3v-7zM2 4.5l6 3 6-3M8 7.5v7',
  tree: 'M2 2.5h5v3H2zM9 7h5v3H9zM9 11.5h5v3H9zM4.5 5.5V13H9M4.5 8.5H9',
  truck: 'M1.5 4h8v7h-8zM9.5 6.5h3l2 2.5v2h-5M4 13a1.3 1.3 0 1 0 0-.01M11.5 13a1.3 1.3 0 1 0 0-.01',
  scale: 'M8 2v12M4 14h8M2.5 5h11M2.5 5L1 9a2 2 0 0 0 3 0zM13.5 5L12 9a2 2 0 0 0 3 0z',
  image: 'M2 2.5h12v11H2zM2 11l3.5-3.5 3 3 2-2 3.5 3.5M10.5 6a1 1 0 1 0 0-.01',
  trash: 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 10h6.6L12 4M6.8 6.5v5M9.2 6.5v5',
  edit: 'M10.5 2.5l3 3L6 13H3v-3z',
};

// Icon: draw one.
export function Icon({
  name,
  size = 16,
  title,
}: {
  name: keyof typeof P | string;
  size?: number;
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      // Hidden from screen readers unless named.
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
    >
      {/* Unknown names show a file. */}
      <path d={P[name] ?? P.file} />
    </svg>
  );
}
