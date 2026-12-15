// No Modules page (owner, 15 Dec 2026): /home is only the landing
// redirector. The shell layout sends the account to Dashboard when
// granted, else its first granted page in menu order, else a plain
// no-access notice — this route itself renders nothing.
export default function HomePage() {
  return null;
}
