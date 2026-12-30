// Runs once when the server starts
export async function register() {
  // Written as a positive check so the database driver is left out of the edge (middleware) build
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTitlePoller } = await import("./lib/twitch/title-poller");
    startTitlePoller();
  }
}
