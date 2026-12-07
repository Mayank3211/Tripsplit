'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Loader2, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Field, Input, Select, Separator } from '@/components/ui';
import { createTrip } from '@/server/actions';

const MODES = [
  ['car', 'Car'],
  ['train', 'Train'],
  ['bus', 'Bus'],
  ['flight', 'Flight'],
] as const;

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
];

function isoDate(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export function NewTripForm({ defaultName }: { defaultName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState(defaultName);
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState(isoDate(0));
  const [endDate, setEndDate] = useState(isoDate(3));
  const [firstMode, setFirstMode] = useState<string>('car');
  const [timezone, setTimezone] = useState('Asia/Kolkata');

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !displayName.trim() || !origin.trim() || !destination.trim()) {
      setError('Fill in the trip name, your name, and both endpoints.');
      return;
    }
    if (endDate < startDate) {
      setError('The end date cannot be before the start date.');
      return;
    }
    setError(null);

    startTransition(async () => {
      const result = await createTrip({
        name,
        displayName,
        origin,
        destination,
        startDate,
        endDate,
        firstMode,
        timezone,
      });
      if (!result.ok) {
        setError(result.message ?? 'Could not create the trip.');
        return;
      }
      toast.success(`Trip created · code ${result.data.joinCode}`);
      router.push(`/trips/${result.data.tripId}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="mt-7 space-y-4">
      <Card className="space-y-4 p-5">
        <Field label="Trip name" htmlFor="trip-name">
          <Input
            id="trip-name"
            placeholder="Rajasthan Road Trip"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>

        <Field label="Your name on this trip" htmlFor="display-name">
          <Input
            id="display-name"
            placeholder="Aman"
            value={displayName}
            maxLength={60}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Origin" htmlFor="origin" hint="Becomes the first stop.">
            <Input
              id="origin"
              placeholder="Delhi"
              value={origin}
              maxLength={60}
              onChange={(e) => setOrigin(e.target.value)}
            />
          </Field>
          <Field label="Destination" htmlFor="destination" hint="Becomes the last stop.">
            <Input
              id="destination"
              placeholder="Udaipur"
              value={destination}
              maxLength={60}
              onChange={(e) => setDestination(e.target.value)}
            />
          </Field>
        </div>

        <Field label="First leg" htmlFor="first-mode" hint="How you get from origin to the next stop.">
          <Select id="first-mode" value={firstMode} onChange={(e) => setFirstMode(e.target.value)}>
            {MODES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </Card>

      <Card className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date" htmlFor="start-date">
            <Input
              id="start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </Field>
          <Field label="End date" htmlFor="end-date">
            <Input
              id="end-date"
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </Field>
        </div>

        <Field
          label="Trip timezone"
          htmlFor="timezone"
          hint="All times and analytics days render in this zone. It locks once an expense exists."
        >
          <Select id="timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </Select>
        </Field>
      </Card>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
        Create trip
      </Button>

      <Separator />
      <p className="text-center text-xs text-slate-500">
        You become the first admin. Share the invite code afterwards.
      </p>
    </form>
  );
}
