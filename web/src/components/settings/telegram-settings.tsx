"use client";

import { useEffect, useState, type FormEvent } from "react";
import { telegramConnection, type TelegramConnection } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function TelegramSettings() {
  const [bot, setBot] = useState<TelegramConnection | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    telegramConnection("GET").then(value => { if (active) setBot(value); })
      .catch(() => { if (active) setError("Could not load the Telegram connection."); });
    return () => { active = false; };
  }, []);

  async function change(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = event?.currentTarget;
    setError("");
    setBusy(true);
    try {
      if (form) {
        const fields = new FormData(form);
        setBot(await telegramConnection("PUT", { token: String(fields.get("token")), owner_id: Number(fields.get("owner")) }));
        form.reset();
      } else {
        setBot(await telegramConnection("DELETE"));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the connection.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid gap-4">
    {bot?.configured && <p role="status" className="text-sm">Connected to @{bot.username}. Send <code>/settings</code> to choose a model.</p>}
    <form onSubmit={change}>
      <fieldset disabled={busy} className="grid gap-3">
        <label className="grid gap-1 text-sm">BotFather token<Input type="password" name="token" autoComplete="off" required /></label>
        <label className="grid gap-1 text-sm">Your numeric Telegram user ID<Input name="owner" defaultValue={bot?.owner_id ?? ""} inputMode="numeric" pattern="[1-9][0-9]*" required /></label>
        <div className="flex gap-2"><Button type="submit">Verify and connect</Button>
          {bot?.configured && <Button type="button" variant="outline" onClick={() => void change()}>Disconnect</Button>}
        </div>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
