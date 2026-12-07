'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRightLeft,
  CalendarClock,
  Crown,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  Field,
  Input,
  Separator,
} from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import {
  addPlaceholder,
  markMemberLeft,
  reactivateMember,
  renameMember,
  setMemberRole,
  setTripStatus,
  updateTripSettings,
} from '@/server/actions';

export interface MemberView {
  id: string;
  name: string;
  type: 'user' | 'placeholder';
  role: 'admin' | 'member';
  joinedAt: string | null;
  leftAt: string | null;
  isViewer: boolean;
}

export function MembersView({
  tripId,
  tripName,
  startDate,
  endDate,
  timezone,
  currency,
  version,
  members,
  isAdmin,
  closed,
  joinCode,
}: {
  tripId: string;
  tripName: string;
  startDate: string;
  endDate: string;
  timezone: string;
  currency: string;
  version: number;
  members: MemberView[];
  isAdmin: boolean;
  closed: boolean;
  joinCode: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [addOpen, setAddOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<MemberView | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const active = members.filter((m) => !m.leftAt);
  const former = members.filter((m) => m.leftAt);
  const placeholders = members.filter((m) => m.type === 'placeholder');

  function run(
    action: () => Promise<{ ok: boolean; message?: string }>,
    success: string,
  ) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.message ?? 'That did not work.');
        return;
      }
      toast.success(success);
      router.refresh();
    });
  }

  function markLeft(member: MemberView) {
    if (!window.confirm(`Mark ${member.name} as having left? Their past shares stay put; future automatic splits exclude them.`)) {
      return;
    }
    run(() => markMemberLeft(member.id, new Date().toISOString()), `${member.name} marked as left`);
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">Members</h2>
            <p className="mt-0.5 text-sm text-slate-400">
              {active.length} active · {placeholders.length} placeholder
              {placeholders.length === 1 ? '' : 's'}
              {former.length > 0 ? ` · ${former.length} left` : ''}
            </p>
          </div>
          {isAdmin ? (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
                <Settings2 className="h-4 w-4" /> Settings
              </Button>
              <Button size="sm" onClick={() => setAddOpen(true)} disabled={closed}>
                <Plus className="h-4 w-4" /> Placeholder
              </Button>
            </div>
          ) : null}
        </div>

        <div className="mt-4 space-y-2">
          {members.map((member) => (
            <div
              key={member.id}
              className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3"
            >
              <Avatar name={member.name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-sm font-medium text-white">{member.name}</p>
                  {member.isViewer ? <Badge variant="muted">you</Badge> : null}
                  {member.role === 'admin' ? (
                    <Badge>
                      <Crown className="h-3 w-3" /> admin
                    </Badge>
                  ) : null}
                  {member.type === 'placeholder' ? (
                    <Badge variant="warning">placeholder</Badge>
                  ) : null}
                  {member.leftAt ? <Badge variant="danger">left</Badge> : null}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {member.type === 'placeholder'
                    ? 'No join instant — explicit assignment only'
                    : member.joinedAt
                      ? `Joined ${formatDateTime(member.joinedAt, timezone)}`
                      : 'Join instant unknown'}
                  {member.leftAt ? ` · Left ${formatDateTime(member.leftAt, timezone)}` : ''}
                </p>
              </div>

              {(isAdmin || member.isViewer) && !closed ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setRenameTarget(member)}
                    title="Rename"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {isAdmin ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      title={member.role === 'admin' ? 'Demote to member' : 'Promote to admin'}
                      onClick={() =>
                        run(
                          () =>
                            setMemberRole(member.id, member.role === 'admin' ? 'member' : 'admin'),
                          'Role updated',
                        )
                      }
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                  {isAdmin && member.type === 'user' ? (
                    member.leftAt ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        title="Reactivate"
                        onClick={() => run(() => reactivateMember(member.id), 'Member reactivated')}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 hover:text-rose-300"
                        title="Mark as left"
                        onClick={() => markLeft(member)}
                      >
                        <LogOut className="h-3.5 w-3.5" />
                      </Button>
                    )
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>

        {pending ? (
          <p className="mt-3 flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-3 w-3 animate-spin" /> updating…
          </p>
        ) : null}
      </Card>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="h-4 w-4 text-emerald-300" /> How participation works
        </h2>
        <div className="mt-3 space-y-2 text-sm leading-relaxed text-slate-400">
          <p>
            Eligibility is decided on <strong className="text-slate-200">instants</strong>, not
            calendar dates. Join at 15:00 and the group&apos;s 11:00 breakfast is not yours to pay.
          </p>
          <p>
            A member who leaves keeps every historical share. Future automatic splits simply exclude
            them, and any admin can still include them explicitly.
          </p>
          <p className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-xs text-amber-200/80">
            <UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Placeholders are never auto-included. They exist so you can track a friend who was there
            before they installed the app — or claim them yourself later with the invite code{' '}
            <span className="font-mono tracking-wider text-amber-100">{joinCode}</span>.
          </p>
        </div>
      </Card>

      {isAdmin ? (
        <>
          <AddPlaceholderDialog open={addOpen} onOpenChange={setAddOpen} tripId={tripId} />
          <RenameDialog
            member={renameTarget}
            onClose={() => setRenameTarget(null)}
            onSave={(member, name) => {
              setRenameTarget(null);
              run(() => renameMember(member.id, name), 'Name updated');
            }}
          />
          <SettingsDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            tripId={tripId}
            tripName={tripName}
            startDate={startDate}
            endDate={endDate}
            timezone={timezone}
            currency={currency}
            version={version}
            closed={closed}
            onToggleStatus={() =>
              run(
                () => setTripStatus(tripId, closed ? 'active' : 'closed'),
                closed ? 'Trip reopened' : 'Trip closed',
              )
            }
          />
        </>
      ) : null}
    </div>
  );
}

function AddPlaceholderDialog({
  open,
  onOpenChange,
  tripId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: string;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await addPlaceholder(tripId, name);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not add the placeholder.');
        return;
      }
      toast.success('Placeholder added — assign them to expenses explicitly');
      setName('');
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Add a placeholder"
        description="A placeholder has no join instant and is never part of an automatic split."
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name" htmlFor="placeholder-name">
            <Input
              id="placeholder-name"
              value={name}
              placeholder="Riya"
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Add placeholder
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({
  member,
  onClose,
  onSave,
}: {
  member: MemberView | null;
  onClose: () => void;
  onSave: (member: MemberView, name: string) => void;
}) {
  return (
    <Dialog open={Boolean(member)} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent title="Rename member" description="This changes the display name only.">
        {member ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              onSave(member, String(data.get('name') ?? ''));
            }}
            className="space-y-4"
          >
            <Field label="Name" htmlFor="rename-input">
              <Input id="rename-input" name="name" defaultValue={member.name} maxLength={60} autoFocus />
            </Field>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" className="flex-1">
                Save
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({
  open,
  onOpenChange,
  tripId,
  tripName,
  startDate,
  endDate,
  timezone,
  currency,
  version,
  closed,
  onToggleStatus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: string;
  tripName: string;
  startDate: string;
  endDate: string;
  timezone: string;
  currency: string;
  version: number;
  closed: boolean;
  onToggleStatus: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(tripName);
  const [start, setStart] = useState(startDate);
  const [end, setEnd] = useState(endDate);
  const [tz, setTz] = useState(timezone);
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await updateTripSettings({
        tripId,
        name,
        startDate: start,
        endDate: end,
        currency,
        timezone: tz,
        expectedVersion: version,
      });
      if (!result.ok) {
        setError(result.message ?? 'Could not save the settings.');
        return;
      }
      toast.success('Trip settings saved');
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Trip settings"
        description="The timezone locks once any expense exists, because it would silently move day boundaries."
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Trip name" htmlFor="settings-name">
            <Input
              id="settings-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Start" htmlFor="settings-start">
              <Input
                id="settings-start"
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
            <Field label="End" htmlFor="settings-end">
              <Input
                id="settings-end"
                type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Timezone" htmlFor="settings-tz">
            <Input id="settings-tz" value={tz} onChange={(e) => setTz(e.target.value)} />
          </Field>

          {error ? (
            <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
              {error}
            </p>
          ) : null}

          <Separator />

          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
            <div>
              <p className="text-sm text-slate-200">{closed ? 'Trip is closed' : 'Trip is active'}</p>
              <p className="text-[11px] text-slate-500">
                {closed ? 'No writes are allowed until reopened.' : 'Members can add and edit.'}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={onToggleStatus}>
              {closed ? 'Reopen' : 'Close trip'}
            </Button>
          </div>

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
              Save settings
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
