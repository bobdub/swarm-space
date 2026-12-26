/** Shown while it isn't known yet who is signed in, in place of anything a visitor or guest would see. */
export function RestoringSession({ storageUnavailable = false }: { storageUnavailable?: boolean }) {
  return (
    <div role="status" aria-label="Opening your account" className="flex min-h-screen flex-col items-center justify-center gap-4">
      <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full" />
      {storageUnavailable && (
        <p className="max-w-xs text-center text-sm text-muted-foreground">
          Restoring your session — this device's storage is busy. Close any
          other tabs of this app and it will continue automatically.
        </p>
      )}
    </div>
  );
}
