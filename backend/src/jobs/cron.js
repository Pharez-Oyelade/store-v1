import cron from "node-cron";
import { processAllSubscriptionExpiries } from "../services/subscription.service.js";

let activeSubscriptionJob = null;
let startupTimer = null;
let isSweepRunning = false;

async function runLockedSweep(source) {
  if (isSweepRunning) {
    console.log(`⏰ [Cron] Skipping overlapping ${source} sweep (already running).`);
    return;
  }
  isSweepRunning = true;
  try {
    console.log(`⏰ [Cron] Running ${source} subscription lifecycle check...`);
    await processAllSubscriptionExpiries();
    console.log(`✅ [Cron] ${source} subscription lifecycle check completed.`);
  } catch (err) {
    console.error(`❌ [Cron] Error during ${source} subscription lifecycle check:`, err.message);
  } finally {
    isSweepRunning = false;
  }
}

export function initCronJobs() {
  console.log("⏰ [Cron] Initializing background cron jobs...");

  // Run daily at 00:00 WAT (Africa/Lagos)
  activeSubscriptionJob = cron.schedule(
    "0 0 * * *",
    () => runLockedSweep("daily"),
    { timezone: "Africa/Lagos" }
  );

  // Initial startup catch-up sweep after 10 seconds
  startupTimer = setTimeout(() => {
    runLockedSweep("startup");
  }, 10_000);
  startupTimer.unref?.();

  return { subscriptionJob: activeSubscriptionJob };
}

export function stopCronJobs() {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (activeSubscriptionJob) {
    activeSubscriptionJob.stop();
    activeSubscriptionJob = null;
  }
}
