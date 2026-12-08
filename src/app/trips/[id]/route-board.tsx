'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Sun,
  TrainFront,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  Field,
  Input,
  Select,
  Textarea,
} from '@/components/ui';
import { formatDateTime, formatDayLabel, fromZonedInputValue, toZonedInputValue } from '@/lib/format';
import type { StopRow } from '@/server/types';
import {
  addStop,
  deleteStop,
  locateMissingStops,
  lookupCoordinates,
  reorderStops,
  updateStop,
} from '@/server/actions';
import type { WeatherResult } from '@/domain/weather';
import { describeWeatherCode } from '@/domain/weather';

const MODE_META = {
  car: { label: 'Car', icon: Car },
  train: { label: 'Train', icon: TrainFront },
  bus: { label: 'Bus', icon: Bus },
  flight: { label: 'Flight', icon: Plane },
  bike: { label: 'Bike', icon: Bike },
  walking: { label: 'Walk', icon: Footprints },
} as const;

type Mode = keyof typeof MODE_META;

function ModeIcon({ mode, className }: { mode: Mode | null; className?: string }) {
  if (!mode) return null;
  const Icon = MODE_META[mode].icon;
  return <Icon className={className} />;
}

export function RouteBoard({
  tripId,
  stops,
  timezone,
  canEdit,
  closed,
  weather,
}: {
  tripId: string;
  stops: StopRow[];
  timezone: string;
  canEdit: boolean;
  closed: boolean;
  weather: Record<string, WeatherResult>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<StopRow | null>(null);
  const [addAfter, setAddAfter] = useState<string | null | undefined>(undefined);
  const [locating, setLocating] = useState(false);

  const editable = canEdit && !closed;
  const missingCoordinates = stops.some((stop) => stop.lat == null || stop.lng == null);

  function locateAll() {
    setLocating(true);
    startTransition(async () => {
      const result = await locateMissingStops(tripId);
      setLocating(false);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not look up the stops.');
        return;
      }
      const { located, failed } = result.data;
      if (located === 0 && failed === 0) {
        toast.info('All stops already have coordinates.');
      } else {
        toast.success(
          `${located} stop${located === 1 ? '' : 's'} located` +
            (failed > 0 ? ` · ${failed} not found, add those manually` : ''),
        );
      }
      router.refresh();
    });
  }

  function remove(stop: StopRow) {
    if (stops.length <= 2) {
      toast.error('A route needs at least an origin and a destination.');
      return;
    }
    if (!window.confirm(`Delete “${stop.name}” from the route?`)) return;
    startTransition(async () => {
      const result = await deleteStop(stop.id, tripId);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not delete the stop.');
        return;
      }
      toast.success('Stop removed');
      router.refresh();
    });
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= stops.length) return;
    const ordered = stops.map((s) => s.id);
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    startTransition(async () => {
      const result = await reorderStops(tripId, ordered);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not reorder the route.');
        return;
      }
      router.refresh();
    });
  }

  function addAt(position: number) {
    // position 0 -> prepend (afterStopId = null)
    setAddAfter(position === 0 ? null : stops[position - 1].id);
  }

  return (
    <div className="space-y-1">
      <div className="flex items-end justify-between gap-3 pb-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">Route</h2>
          <p className="text-sm text-slate-400">
            {stops[0]?.name ?? '—'} to {stops[stops.length - 1]?.name ?? '—'} · {stops.length} stops
          </p>
        </div>
        {editable ? (
          <div className="flex gap-2">
            {missingCoordinates ? (
              <Button size="sm" variant="outline" onClick={locateAll} disabled={locating}>
                {locating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LocateFixed className="h-4 w-4" />
                )}
                Locate stops
              </Button>
            ) : null}
            <Button size="sm" onClick={() => addAt(stops.length)}>
              <Plus className="h-4 w-4" /> Add stop
            </Button>
          </div>
        ) : null}
      </div>

      {stops.map((stop, index) => (
        <div key={stop.id}>
          {index > 0 ? (
            <div className="flex items-center gap-2 py-1 pl-4">
              <span className="h-6 w-px bg-white/15" />
              <span className="flex items-center gap-1.5 text-xs text-slate-500">
                <ModeIcon mode={stop.mode_from_prev as Mode | null} className="h-3.5 w-3.5" />
                {stop.mode_from_prev
                  ? `by ${MODE_META[stop.mode_from_prev as Mode].label.toLowerCase()}`
                  : 'leg'}
              </span>
              {editable ? (
                <button
                  type="button"
                  onClick={() => addAt(index)}
                  className="ml-auto rounded-md px-1.5 py-0.5 text-xs text-slate-500 opacity-70 transition hover:bg-white/5 hover:text-emerald-300 hover:opacity-100"
                >
                  + insert here
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="relative flex gap-3">
            <div className="flex flex-col items-center pt-4">
              <span
                className={
                  index === 0 || index === stops.length - 1
                    ? 'flex h-7 w-7 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/15 text-[11px] font-semibold text-emerald-200'
                    : 'flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/5 text-[11px] font-semibold text-slate-300'
                }
              >
                {index + 1}
              </span>
              {index < stops.length - 1 ? <span className="mt-1 w-px flex-1 bg-white/10" /> : null}
            </div>

            <div className="mb-2 flex-1 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate font-medium text-white">{stop.name}</h3>
                    {index === 0 ? <Badge variant="muted">origin</Badge> : null}
                    {index === stops.length - 1 ? <Badge variant="info">destination</Badge> : null}
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {stop.arrival_at ? (
                      <>Arrive {formatDateTime(stop.arrival_at, timezone)}</>
                    ) : (
                      'No arrival time'
                    )}
                    {stop.departure_at ? (
                      <> · Leave {formatDateTime(stop.departure_at, timezone)}</>
                    ) : null}
                  </p>
                  {stop.notes ? (
                    <p className="mt-2 whitespace-pre-line text-sm text-slate-300">{stop.notes}</p>
                  ) : null}
                  <StopWeather result={weather[stop.id]} />
                </div>

                {editable ? (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={pending || index === 0}
                      onClick={() => move(index, -1)}
                      title="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={pending || index === stops.length - 1}
                      onClick={() => move(index, 1)}
                      title="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => setEditing(stop)}
                      title="Edit stop"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:text-rose-300"
                      onClick={() => remove(stop)}
                      title="Delete stop"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ))}

      {editable ? (
        <Button variant="outline" className="mt-2 w-full" onClick={() => addAt(stops.length)}>
          <MapPin className="h-4 w-4" /> Add a stop at the end
        </Button>
      ) : null}

      <StopDialog
        key={editing?.id ?? (addAfter === undefined ? 'closed' : `after-${addAfter}`)}
        tripId={tripId}
        timezone={timezone}
        stop={editing}
        afterStopId={addAfter}
        onClose={() => {
          setEditing(null);
          setAddAfter(undefined);
        }}
        open={Boolean(editing) || addAfter !== undefined}
      />
    </div>
  );
}

function StopWeather({ result }: { result?: WeatherResult }) {
  if (!result) return null;

  if (result.status !== 'ok') {
    return (
      <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
        <Cloud className="mt-0.5 h-3 w-3 shrink-0" />
        {result.message}
      </p>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {result.days.slice(0, 3).map((day) => {
        const { label, icon } = describeWeatherCode(day.weatherCode);
        const Icon = WEATHER_ICONS[icon];
        return (
          <span
            key={day.date}
            title={label}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-slate-300"
          >
            <Icon className="h-3.5 w-3.5 text-sky-300" />
            <span className="text-slate-400">{formatDayLabel(day.date)}</span>
            <span className="tabular-nums">
              {day.tempMaxC == null ? '–' : `${Math.round(day.tempMaxC)}°`}
              <span className="text-slate-500">
                /{day.tempMinC == null ? '–' : `${Math.round(day.tempMinC)}°`}
              </span>
            </span>
            {day.precipitationProbability != null ? (
              <span className="tabular-nums text-sky-300/80">
                {Math.round(day.precipitationProbability)}%
              </span>
            ) : null}
            {day.windSpeedKmh != null ? (
              <span className="tabular-nums text-slate-500">
                {Math.round(day.windSpeedKmh)} km/h
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

const WEATHER_ICONS = {
  sun: Sun,
  'cloud-sun': CloudSun,
  cloud: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  storm: CloudLightning,
} as const;

function StopDialog({
  tripId,
  timezone,
  stop,
  afterStopId,
  open,
  onClose,
}: {
  tripId: string;
  timezone: string;
  stop: StopRow | null;
  afterStopId: string | null | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(stop?.name ?? '');
  const [arrival, setArrival] = useState(
    stop?.arrival_at ? toZonedInputValue(stop.arrival_at, timezone) : '',
  );
  const [departure, setDeparture] = useState(
    stop?.departure_at ? toZonedInputValue(stop.departure_at, timezone) : '',
  );
  const [notes, setNotes] = useState(stop?.notes ?? '');
  const [mode, setMode] = useState<string>(stop?.mode_from_prev ?? 'car');
  const [lat, setLat] = useState(stop?.lat != null ? String(stop.lat) : '');
  const [lng, setLng] = useState(stop?.lng != null ? String(stop.lng) : '');
  const [looking, setLooking] = useState(false);

  function findOnMap() {
    if (!name.trim()) {
      toast.error('Type the stop name first.');
      return;
    }
    setLooking(true);
    lookupCoordinates(name).then((result) => {
      setLooking(false);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not find that place.');
        return;
      }
      setLat(String(result.data.lat));
      setLng(String(result.data.lng));
      toast.success(`Found ${result.data.label}`);
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      toast.error('Give the stop a name.');
      return;
    }

    const hasLat = lat.trim() !== '';
    const hasLng = lng.trim() !== '';
    if (hasLat !== hasLng) {
      toast.error('Latitude and longitude must be provided together.');
      return;
    }
    let latValue: number | null = null;
    let lngValue: number | null = null;
    if (hasLat && hasLng) {
      latValue = Number(lat);
      lngValue = Number(lng);
      if (
        !Number.isFinite(latValue) ||
        !Number.isFinite(lngValue) ||
        latValue < -90 ||
        latValue > 90 ||
        lngValue < -180 ||
        lngValue > 180
      ) {
        toast.error('Latitude must be −90…90 and longitude −180…180.');
        return;
      }
    }

    const arrivalIso = arrival ? fromZonedInputValue(arrival, timezone).toISOString() : null;
    const departureIso = departure ? fromZonedInputValue(departure, timezone).toISOString() : null;

    startTransition(async () => {
      const result = stop
        ? await updateStop({
            stopId: stop.id,
            name,
            arrivalAt: arrivalIso,
            departureAt: departureIso,
            notes: notes || null,
            mode: mode as Mode,
            lat: latValue,
            lng: lngValue,
          })
        : await addStop({
            tripId,
            afterStopId: afterStopId ?? null,
            name,
            arrivalAt: arrivalIso,
            departureAt: departureIso,
            notes: notes || null,
            mode: mode as Mode,
            lat: latValue,
            lng: lngValue,
          });

      if (!result.ok) {
        toast.error(result.message ?? 'Could not save the stop.');
        return;
      }
      toast.success(stop ? 'Stop updated' : 'Stop added');
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={stop ? 'Edit stop' : 'Add a stop'}
        description="Times are entered in the trip's timezone and stored as instants."
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Stop name" htmlFor="stop-name">
            <Input
              id="stop-name"
              value={name}
              placeholder="Jaipur"
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <Field
            label="Travel mode into this stop"
            htmlFor="stop-mode"
            hint={stop ? 'Applies to the leg from the previous stop.' : undefined}
          >
            <Select id="stop-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              {Object.entries(MODE_META).map(([value, meta]) => (
                <option key={value} value={value}>
                  {meta.label}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Arrival" htmlFor="stop-arrival">
              <Input
                id="stop-arrival"
                type="datetime-local"
                value={arrival}
                onChange={(e) => setArrival(e.target.value)}
              />
            </Field>
            <Field label="Departure" htmlFor="stop-departure">
              <Input
                id="stop-departure"
                type="datetime-local"
                value={departure}
                onChange={(e) => setDeparture(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Notes" htmlFor="stop-notes">
            <Textarea
              id="stop-notes"
              value={notes}
              placeholder="Hawa Mahal at sunrise, breakfast at LMB…"
              maxLength={400}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Latitude" htmlFor="stop-lat" hint="Optional, e.g. 26.9124">
              <Input
                id="stop-lat"
                inputMode="decimal"
                value={lat}
                placeholder="26.9124"
                onChange={(e) => setLat(e.target.value)}
              />
            </Field>
            <Field label="Longitude" htmlFor="stop-lng" hint="Optional, e.g. 75.7873">
              <Input
                id="stop-lng"
                inputMode="decimal"
                value={lng}
                placeholder="75.7873"
                onChange={(e) => setLng(e.target.value)}
              />
            </Field>
          </div>
          <div className="-mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              Both or neither. Leave empty and the map stays clean.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={findOnMap}
              disabled={looking}
            >
              {looking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5" />
              )}
              Find on map
            </Button>
          </div>

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {stop ? 'Save stop' : 'Add stop'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
