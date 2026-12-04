import React from 'react';

export const GuitaristSvg = () => (
  <svg viewBox="0 0 100 100" className="w-full h-full">
    <circle cx="50" cy="50" r="48" fill="#E2F1AF" />
    <path d="M25 85 C25 68 38 60 50 60 C62 60 75 68 75 85 Z" fill="#1E3A8A" />
    <circle cx="50" cy="42" r="13" fill="#FED7AA" />
    <path d="M38 39 C38 25 62 25 62 39 C58 33 42 33 38 39 Z" fill="#F59E0B" />
    {/* Guitar */}
    <path d="M 20 72 L 80 43 L 75 32 L 15 61 Z" fill="#1D4ED8" />
    <path d="M 28 67 L 76 45" stroke="#FFFFFF" strokeWidth="1.5" />
    <circle cx="22" cy="69" r="6" fill="#FBBF24" />
    {/* Hands */}
    <circle cx="34" cy="64" r="4" fill="#FED7AA" />
    <circle cx="68" cy="48" r="4" fill="#FED7AA" />
    {/* Sparkles */}
    <path d="M80 20 L82 25 L87 27 L82 29 L80 34 L78 29 L73 27 L78 25 Z" fill="#FBBF24" />
    <path d="M15 35 L16 38 L19 39 L16 40 L15 43 L14 40 L11 39 L14 38 Z" fill="#FBBF24" />
  </svg>
);

export const DispatcherSvg = () => (
  <svg viewBox="0 0 100 100" className="w-full h-full">
    <circle cx="50" cy="50" r="48" fill="#ECFDF5" />
    <path d="M25 85 C25 68 38 60 50 60 C62 60 75 68 75 85 Z" fill="#059669" />
    <circle cx="50" cy="40" r="14" fill="#FDE047" />
    <path d="M36 40 A14 14 0 0 1 64 40" fill="none" stroke="#1F2937" strokeWidth="3" />
    <rect x="33" y="38" width="4" height="8" rx="2" fill="#1F2937" />
    <rect x="63" y="38" width="4" height="8" rx="2" fill="#1F2937" />
    <path d="M35 44 L45 48" fill="none" stroke="#1F2937" strokeWidth="2" strokeLinecap="round" />
    <rect x="70" y="15" width="12" height="12" rx="2" fill="#10B981" transform="rotate(15 76 21)" />
  </svg>
);

export const DriverSvg = () => (
  <svg viewBox="0 0 100 100" className="w-full h-full">
    <circle cx="50" cy="50" r="48" fill="#FFF7ED" />
    <path d="M25 85 C25 68 38 60 50 60 C62 60 75 68 75 85 Z" fill="#D97706" />
    <circle cx="50" cy="40" r="14" fill="#FED7AA" />
    <path d="M33 34 C33 26 67 26 67 34 Z" fill="#1F2937" />
    <path d="M33 34 L67 34 L73 38 L27 38 Z" fill="#4B5563" />
    <circle cx="50" cy="72" r="12" fill="none" stroke="#1F2937" strokeWidth="3.5" />
    <line x1="50" y1="60" x2="50" y2="84" stroke="#1F2937" strokeWidth="2.5" />
    <line x1="38" y1="72" x2="62" y2="72" stroke="#1F2937" strokeWidth="2.5" />
  </svg>
);

export const AdminSvg = () => (
  <svg viewBox="0 0 100 100" className="w-full h-full">
    <circle cx="50" cy="50" r="48" fill="#F5F3FF" />
    <path d="M25 85 C25 68 38 60 50 60 C62 60 75 68 75 85 Z" fill="#7C3AED" />
    <circle cx="50" cy="40" r="14" fill="#F5D0FE" />
    <path d="M42 60 L50 72 L58 60 Z" fill="#FFFFFF" />
    <path d="M48 68 L52 68 L54 85 L46 85 Z" fill="#EF4444" />
    <rect x="38" y="36" width="10" height="6" rx="1.5" fill="none" stroke="#1F2937" strokeWidth="2" />
    <rect x="52" y="36" width="10" height="6" rx="1.5" fill="none" stroke="#1F2937" strokeWidth="2" />
    <line x1="48" y1="39" x2="52" y2="39" stroke="#1F2937" strokeWidth="2" />
  </svg>
);

export function renderUserAvatarHelper(avatarUrl: string | undefined, name: string, sizeClass = "h-10 w-10") {
  if (avatarUrl === 'PRESET_GUITARIST') {
    return <div className={`${sizeClass} shrink-0 rounded-full overflow-hidden bg-slate-100 border border-slate-200 shadow-inner`}><GuitaristSvg /></div>;
  }
  if (avatarUrl === 'PRESET_DISPATCHER') {
    return <div className={`${sizeClass} shrink-0 rounded-full overflow-hidden bg-slate-100 border border-slate-200 shadow-inner`}><DispatcherSvg /></div>;
  }
  if (avatarUrl === 'PRESET_DRIVER') {
    return <div className={`${sizeClass} shrink-0 rounded-full overflow-hidden bg-slate-100 border border-slate-200 shadow-inner`}><DriverSvg /></div>;
  }
  if (avatarUrl === 'PRESET_ADMIN') {
    return <div className={`${sizeClass} shrink-0 rounded-full overflow-hidden bg-slate-100 border border-slate-200 shadow-inner`}><AdminSvg /></div>;
  }
  if (avatarUrl && (avatarUrl.startsWith('data:image/') || avatarUrl.startsWith('http'))) {
    return <img src={avatarUrl} alt={name} className={`${sizeClass} shrink-0 rounded-full object-cover border border-slate-200 shadow-sm`} referrerPolicy="no-referrer" />;
  }

  const firstLetter = name.charAt(0).toUpperCase();
  const colors = [
    'from-blue-500 to-indigo-600',
    'from-emerald-500 to-teal-600',
    'from-rose-500 to-pink-600',
    'from-amber-500 to-orange-600',
    'from-violet-500 to-purple-600'
  ];
  const colorIndex = name.charCodeAt(0) % colors.length;

  return (
    <div className={`${sizeClass} shrink-0 rounded-full bg-gradient-to-tr ${colors[colorIndex]} flex items-center justify-center text-white font-black text-sm shadow-sm select-none`}>
      {firstLetter}
    </div>
  );
}
