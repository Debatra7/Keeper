import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

// User manual (Settings → Guide). Plain-language tour of every Keeper feature.
// Keep copy short and friendly — this is read by people who just installed the app.

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="settings-section">
      <button
        type="button"
        aria-expanded={open}
        className="group -mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-[var(--surface-soft)]"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="text-[calc(15px_*_var(--font-scale,_1))] font-semibold leading-snug text-[var(--text)]">
          {title}
        </span>
        <ChevronDown
          size={15}
          className={`ml-auto shrink-0 text-[var(--muted)] transition-all group-hover:text-[var(--text)] ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-2 px-2 pb-1 text-[calc(14px_*_var(--font-scale,_1))] leading-relaxed text-[var(--muted)]">
          {children}
        </div>
      )}
    </div>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item) => (
        <li key={item} className="flex gap-2">
          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[var(--accent)]" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Keys({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function ManualPanel() {
  return (
    <div>
      <Section title="WELCOME TO KEEPER">
        <p>
          Keeper is your own corner of the internet — a place to save websites you love, organize
          them into collections, and decorate your dashboard. Everything is stored first on your
          device, so it works even without internet, and it syncs to the cloud when you sign in.
        </p>
        <p>
          You can start right away without an account. Your workspace lives on this device until you
          sign in, which unlocks backups and syncing across all your devices.
        </p>
      </Section>

      <Section title="GETTING STARTED">
        <Bullets
          items={[
            'Open Keeper and you land on your dashboard — the search bar and widgets live here.',
            'Click the lock icon in the top bar (or Settings → Profile) to sign in or create an account with just an email and password.',
            'Not ready to sign in? No problem — keep working locally. Your data stays on this device and waits for you.',
            'When you sign in with existing local data, Keeper offers to merge it into your account so nothing is lost.',
          ]}
        />
      </Section>

      <Section title="COLLECTIONS & SITES">
        <p>
          A <strong className="text-[var(--text)]">collection</strong> is like a folder — a tab at
          the top of the screen holding related websites. A{' '}
          <strong className="text-[var(--text)]">site</strong> is one saved bookmark: a name, a
          link, and a favicon.
        </p>
        <Bullets
          items={[
            'Create a collection with the "+" tab at the end of the tab strip, or right-click a tab for options like rename, copy, and delete.',
            'Add a site with the "+" card inside a collection, or press Ctrl+Shift+A anywhere.',
            'Click a site card to open it. Drag cards to reorder them, or drag one onto another collection to move it.',
            'Right-click any site card for quick actions: open, edit, copy link, move to collection, or remove.',
            'Drag the collection tabs themselves to reorder them. If you have many, use the arrows at the strip’s edge to page through them.',
          ]}
        />
      </Section>

      <Section title="SEARCH">
        <p>
          Press <Keys>Ctrl</Keys>+<Keys>K</Keys> (or click the search bar on the dashboard) to jump
          to any saved site instantly. Search matches site names, links, and collection names.
        </p>
        <p>
          If nothing saved matches, the search can take you to Google for the same words — handy for
          finding something you haven’t saved yet.
        </p>
      </Section>

      <Section title="DASHBOARD WIDGETS">
        <p>Widgets are little cards on your dashboard. Keeper ships with three:</p>
        <Bullets
          items={[
            'Clock — the time (and optionally the date), with its own accent color and size.',
            'Calendar — this week at a glance, with options for the first day of the week and today’s highlight.',
            'List — a quick checklist that can show links.',
          ]}
        />
        <p>
          Drag widgets anywhere on the dashboard and resize them from the corner. Use the widget’s
          own buttons to lock it in place, bring it to the front, or remove it. Add new ones with
          the widget button in the dashboard controls. Fine-tune each widget under Settings →
          Widgets.
        </p>
      </Section>

      <Section title="MAKE IT YOURS (APPEARANCE)">
        <p>
          Settings → Appearance lets you restyle the whole app. Changes preview live as you tweak
          them — press Save to keep them or Cancel to go back.
        </p>
        <Bullets
          items={[
            'Accent color — the highlight color used for buttons, links, and selections.',
            'Background — a solid color, a two-tone blend, or your own image.',
            'Font & size — pick a typeface and small / medium / large text.',
            'Region (under Profile) — language, time zone, 12/24-hour clock, and date style for clocks, calendars, and widgets.',
          ]}
        />
        <p>
          Don’t want to fiddle? Settings → Appearance → Themes lets you save your whole look as a
          theme, switch between saved themes, and even export them to share.
        </p>
      </Section>

      <Section title="LISTS & STYLING">
        <Bullets
          items={[
            'Lists (Settings → Collections → Lists) are simple ordered checklists — great for reading queues, project steps, or "watch later" piles. Items can be plain text or links to sites.',
            'Styling (Settings → Collections) controls how collection tabs and cards look across your workspace.',
          ]}
        />
      </Section>

      <Section title="SYNC & BACKUPS">
        <p>
          When you’re signed in, Keeper quietly syncs your workspace to the cloud so every device
          shows the same collections, sites, widgets, lists, and themes. The sync badge in the top
          bar shows whether you’re online, syncing, or have pending changes.
        </p>
        <Bullets
          items={[
            'Everything still works offline — changes queue up on your device and send when you reconnect.',
            'Settings → Data → Sync diagnostics shows connection status, pending changes, retry buttons, and the devices signed in to your account (you can revoke or restore sync devices and sign out other sessions).',
            'Checkpoints (Settings → Data → Checkpoints) are point-in-time snapshots of your workspace. Make one before a big cleanup, preview what’s inside, or restore it if you ever need to go back.',
          ]}
        />
      </Section>

      <Section title="IMPORT & EXPORT">
        <p>Settings → Data → Import / export moves your data around:</p>
        <Bullets
          items={[
            'Export a full workspace backup or just selected collections as a Keeper file.',
            'Import Keeper files, or bring in bookmarks exported from Chrome, Firefox, Edge, or Safari as HTML — duplicates are skipped automatically.',
            'Use a backup file to move your workspace to a new computer.',
          ]}
        />
      </Section>

      <Section title="ACTIVITY">
        <p>
          Settings → Data → Activity is a simple history of recent changes — collections added,
          sites saved, settings updated — so you can see what happened and when.
        </p>
      </Section>

      <Section title="ACCOUNT & SAFETY">
        <Bullets
          items={[
            'Profile → Hide my email masks your sign-in address everywhere in the app.',
            'Delete account schedules removal after a 14-day grace period — cancel anytime before then.',
            'Settings → Data → Account → Delete data offers three scopes: wipe just this device, just the cloud, or everything (factory reset). You slide a control to confirm, and your account login is always kept unless you delete the account itself.',
            'Keeper never silently deletes your data — deletions are recoverable through checkpoints and sync, and pending changes are never thrown away.',
          ]}
        />
      </Section>

      <Section title="KEYBOARD SHORTCUTS">
        <div className="flex flex-col gap-1.5">
          {(
            [
              ['Ctrl+K', 'Search your saved sites'],
              ['Ctrl+Shift+A', 'Add a new site'],
              ['Ctrl+Shift+H', 'Back to the dashboard'],
              ['Ctrl+,', 'Open settings'],
              ['Ctrl+/', 'Keyboard shortcuts cheat sheet'],
              ['Esc', 'Close whatever is open on top'],
              ['Right-click', 'Context menus everywhere'],
            ] as const
          ).map(([keys, desc]) => (
            <div key={keys} className="flex items-center justify-between gap-3">
              <span>{desc}</span>
              <span className="kbd shrink-0">{keys}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="GOOD TO KNOW">
        <Bullets
          items={[
            'Keeper works offline. Your data lives on your device first and syncs when it can.',
            'Anonymous (signed-out) workspaces have sensible limits — sign in for unlimited room and cloud backup.',
            'Nothing is ever lost silently: deletions use recoverable trash-style tombstones, and checkpoints give you a safety net.',
            'Stuck? Settings → Data → Sync diagnostics shows exactly what’s happening, and Activity shows recent changes.',
          ]}
        />
      </Section>

      <p className="mt-4 border-t border-[var(--line)] px-2 pt-4 text-[calc(11px_*_var(--font-scale,_1))] text-[var(--muted)]/70">
        © {new Date().getFullYear()} Debatra. Keeper — all rights reserved.
      </p>
    </div>
  );
}
