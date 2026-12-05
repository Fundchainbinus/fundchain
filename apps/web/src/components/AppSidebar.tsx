import { Award, Banknote, BookOpen, Building2, ClipboardCheck, House, LayoutDashboard, ScrollText, ShieldCheck, UserRound } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useMe } from '../lib/hooks';
import { RoleCard } from './RoleCard';

const ADMIN_MENU = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true, filled: true },
  { to: '/admin/reviews', label: 'Review Campaign', icon: ClipboardCheck, end: false, filled: false },
  { to: '/admin/integrity', label: 'Integritas', icon: ShieldCheck, end: false, filled: false },
  { to: '/admin/disbursements', label: 'Pencairan', icon: Banknote, end: false, filled: false },
  { to: '/admin/csr', label: 'Mitra CSR', icon: Building2, end: false, filled: false },
  { to: '/admin/audit', label: 'Audit Log', icon: ScrollText, end: false, filled: false },
];

/**
 * Sidebar biru BINUSMaya (Frame-1..5): kartu Role + menu. Di area admin berisi menu admin,
 * di area mahasiswa berisi menu FundChain. Dibuka/tutup lewat ikon grid di header.
 */
export function AppSidebar({
  inAdmin,
  onNavigate,
  onOpenGuide,
}: {
  inAdmin: boolean;
  onNavigate?: () => void;
  onOpenGuide?: () => void;
}) {
  const { me, isAdmin } = useMe();
  const menu = inAdmin
    ? ADMIN_MENU
    : [
        { to: '/', label: 'FundChain', icon: House, end: true, filled: false },
        { to: '/csr', label: 'Mitra CSR', icon: Building2, end: false, filled: false },
        ...(me
          ? [
              { to: '/my/campaigns', label: 'Ruang Mahasiswa', icon: UserRound, end: false, filled: false },
              { to: '/my/points', label: 'Poin Comserve', icon: Award, end: false, filled: false },
            ]
          : []),
        ...(isAdmin ? [{ to: '/admin', label: 'Admin', icon: LayoutDashboard, end: false, filled: true }] : []),
      ];

  return (
    <div className="flex h-full flex-col text-white">
      {/* CHANGE berpindah antara area admin dan area mahasiswa. */}
      <RoleCard
        role={inAdmin ? 'Admin' : !me ? 'Pengunjung' : isAdmin ? 'Admin' : 'Student'}
        name={me?.name}
        changeTo={isAdmin ? (inAdmin ? '/' : '/admin') : undefined}
        className="m-3"
      />
      <nav className="flex flex-col pt-1" aria-label={inAdmin ? 'Menu admin' : 'Menu FundChain'} onClick={onNavigate}>
        {menu.map((m) => (
          <NavLink
            key={m.to}
            to={m.to}
            end={m.end}
            className={({ isActive }) =>
              `ml-0.5 flex items-center gap-3 whitespace-nowrap rounded-l-full px-4 py-2.5 text-[17px] font-bold transition ${
                isActive ? 'bg-navy-deep text-white' : 'text-white hover:bg-white/10'
              }`
            }
          >
            <m.icon size={20} aria-hidden fill={m.filled ? 'currentColor' : 'none'} /> {m.label}
          </NavLink>
        ))}
      </nav>
      {onOpenGuide && (
        <div className="mt-auto border-t border-white/15 p-3">
          <button
            type="button"
            onClick={onOpenGuide}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-white/90 transition hover:bg-white/10 hover:text-white"
          >
            <BookOpen size={18} aria-hidden /> Panduan Pengguna
          </button>
        </div>
      )}
    </div>
  );
}
