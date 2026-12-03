import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { notify } from "@/lib/announce";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAppState, actions } from "@/lib/store";
import { validateProjectName, type Season } from "@/lib/model";

type RoomKey = "homecoming" | "springfest";
const ROOMS: Record<RoomKey, {
  name: string; band: string; primary: string; accent: string; cta: string;
  subtitle: string; schedule: { id: string; time: string; label: string }[];
}> = {
  homecoming: {
    name: "Homecoming", band: "bg-navy text-paper", primary: "#003352", accent: "#B8860B", cta: "Save the date",
    subtitle: "Concept event page for Homecoming on the Yard.",
    schedule: [{ id: "s1", time: "Thu 6 PM", label: "Yardfest kickoff (sample)" }],
  },
  springfest: {
    name: "Spring Fest", band: "bg-cardinal text-paper", primary: "#E51937", accent: "#003352", cta: "RSVP",
    subtitle: "Concept event page for Spring Fest on the Yard.",
    schedule: [{ id: "s1", time: "Fri 4 PM", label: "Opening set (sample)" }],
  },
};

export function NewProjectDialog({
  trigger,
  defaultName = "",
  defaultSeason = null,
  defaultOrg,
  onCreated,
  navigateToEditor = true,
}: {
  trigger: ReactNode;
  defaultName?: string;
  defaultSeason?: Season;
  defaultOrg?: string;
  onCreated?: (id: string) => void;
  navigateToEditor?: boolean;
}) {
  const { orgs } = useAppState();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);
  const [org, setOrg] = useState(defaultOrg ?? "");
  const [season, setSeason] = useState<string>(defaultSeason ?? "none");
  const [error, setError] = useState<string | null>(null);

  const locked = defaultSeason ? ROOMS[defaultSeason] : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateProjectName(name) ?? (org ? null : "Choose a student group (Step 2).");
    setError(err);
    if (err) return;
    const s = season === "none" ? null : (season as Season);
    const room = s ? ROOMS[s] : null;
    const template = room
      ? { title: name, subtitle: room.subtitle, cta: room.cta, primary: room.primary, accent: room.accent, schedule: room.schedule }
      : undefined;
    const id = actions.createProject({ name, orgId: org, season: s, ...(template ? { template } : {}) });
    notify.success("Project created and saved in this browser");
    setOpen(false);
    setName(defaultName);
    onCreated?.(id);
    if (navigateToEditor) navigate({ to: "/editor", search: { id } });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setError(null); setOrg((v) => v || defaultOrg || orgs[0]?.id || ""); } }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            {locked && <p className={`rounded-sm px-3 py-1.5 text-xs font-semibold uppercase tracking-wide ${locked.band}`}>{locked.name} room</p>}
            <DialogTitle className="font-display text-3xl text-navy">{locked ? `Start a ${locked.name} page` : "Create project"}</DialogTitle>
            <p className="text-sm font-semibold">{locked ? `${locked.name} room` : "New project"} · 3 short steps</p>
            <DialogDescription>Answer three quick questions to start a page. It is saved on this device only: no server, no sharing.</DialogDescription>
          </DialogHeader>
          <div className="my-5 space-y-4">
            <div className="rounded-md border bg-cream p-3 text-sm">
              <p className="eyebrow">Example of a finished request</p>
              <ul className="mt-1 space-y-0.5">
                <li>Step 1: “Spring Fest Event Page”</li>
                <li>Step 2: a student group such as your org studio</li>
                <li>Step 3: Spring Fest room (or leave blank)</li>
              </ul>
            </div>
            <div>
              <Label htmlFor="np-name">Step 1 · Name your page</Label>
              <p id="np-name-hint" className="text-xs text-muted-foreground">A short title people will see, like “Spring Fest Event Page”.</p>
              <Input id="np-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spring Fest Event Page" aria-invalid={!!error} aria-describedby="np-name-hint np-err" autoFocus />
            </div>
            <div>
              <Label htmlFor="np-org">Step 2 · Which student group is this for?</Label>
              <p id="np-org-hint" className="text-xs text-muted-foreground">Pick the club or org studio that owns this page.</p>
              <Select value={org} onValueChange={setOrg}>
                <SelectTrigger id="np-org" aria-describedby="np-org-hint"><SelectValue placeholder="Choose a student group" /></SelectTrigger>
                <SelectContent>{orgs.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              {locked ? (
                <>
                  <p className="text-sm font-medium">Step 3 · Is this for a campus event? (optional)</p>
                  <p className="mt-1 rounded-md border bg-card p-2 text-sm">Yes. This page is locked to the {locked.name} room, so colors and the “{locked.cta}” button are set for you.</p>
                </>
              ) : (
                <>
                  <Label htmlFor="np-season">Step 3 · Is this for a campus event? (optional)</Label>
                  <p id="np-season-hint" className="text-xs text-muted-foreground">Choose a room to start with that event’s colors and button, or leave it as None.</p>
                  <Select value={season} onValueChange={setSeason}>
                    <SelectTrigger id="np-season" aria-describedby="np-season-hint"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      <SelectItem value="homecoming">Homecoming room</SelectItem>
                      <SelectItem value="springfest">Spring Fest room</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>
            <p id="np-err" role="alert" className="min-h-5 text-sm font-medium text-cardinal">{error}</p>
          </div>
          <DialogFooter className="sticky bottom-0 -mx-1 border-t bg-background px-1 pt-3 pb-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cardinal">Create project</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
