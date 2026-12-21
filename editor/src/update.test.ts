import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECK_GAP_MS, type InstallEvent, InstallOffer, reloadAfterSaving, UpdateWatch, type WorkerContainer } from './update.ts';

/** A stand-in for `navigator.serviceWorker`: tests decide when the controller changes and what `update()` does. */
class FakeContainer implements WorkerContainer {
  controller: unknown;
  updates = 0;
  registered = true;
  failUpdate = false;
  private listener: (() => void) | undefined;
  constructor(controller: unknown) {
    this.controller = controller;
  }
  addEventListener(_type: 'controllerchange', listener: () => void): void {
    this.listener = listener;
  }
  async getRegistration(): Promise<{ update(): Promise<unknown> } | undefined> {
    if (!this.registered) return undefined;
    return {
      update: async () => {
        this.updates++;
        if (this.failUpdate) throw new TypeError('Failed to update a ServiceWorker: the network is down');
      },
    };
  }
  takeOver(controller: unknown = {}): void {
    this.controller = controller;
    this.listener?.();
  }
}

test('a new version is announced only when a worker takes over a page that already had one', () => {
  const container = new FakeContainer({});
  const watch = new UpdateWatch(container);
  assert.equal(watch.state.get(), 'current');
  container.takeOver();
  assert.equal(watch.state.get(), 'ready');
});

test('the first worker taking over a page that had none is not news', () => {
  const container = new FakeContainer(null);
  const watch = new UpdateWatch(container);
  container.takeOver();
  assert.equal(watch.state.get(), 'current', 'the page just installed the worker; it already has the newest files');
  container.takeOver();
  assert.equal(watch.state.get(), 'ready', 'a second takeover is an update');
});

test('Later hides the bar until the next new version', () => {
  const container = new FakeContainer({});
  const watch = new UpdateWatch(container);
  watch.later();
  assert.equal(watch.state.get(), 'current', 'there is nothing to put off yet');
  container.takeOver();
  watch.later();
  assert.equal(watch.state.get(), 'later');
  container.takeOver();
  assert.equal(watch.state.get(), 'ready', 'a newer version asks again');
});

test('looking for a newer worker is rate limited, silent offline, and does nothing without a registration', async () => {
  let t = 1_000_000;
  const container = new FakeContainer({});
  const watch = new UpdateWatch(container, () => t);
  assert.equal(await watch.check(), true);
  assert.equal(await watch.check(), false, 'a second look in the same minute is skipped');
  assert.equal(container.updates, 1);
  t += CHECK_GAP_MS - 1;
  assert.equal(await watch.check(), false);
  t += 1;
  container.failUpdate = true;
  assert.equal(await watch.check(), false, 'a failed look is not an error for the page');
  assert.equal(container.updates, 2);
  t += CHECK_GAP_MS;
  container.failUpdate = false;
  container.registered = false;
  assert.equal(await watch.check(), false);
  assert.equal(container.updates, 2, 'no registration, no update call');
});

/** A `beforeinstallprompt` event with the two members the page uses. */
function installEvent(outcome: 'accepted' | 'dismissed'): InstallEvent & { prompted: number } {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as InstallEvent & { prompted: number };
  event.prompted = 0;
  Object.assign(event, {
    prompt: async () => {
      event.prompted++;
    },
    userChoice: Promise.resolve({ outcome }),
  });
  return event;
}

test('an install offer is kept until the person asks, shows the browser question once, and goes away', async () => {
  const offer = new InstallOffer();
  assert.equal(offer.available.get(), false);
  assert.equal(await offer.ask(), 'unavailable');
  const event = installEvent('accepted');
  offer.offer(event);
  assert.equal(offer.available.get(), true);
  assert.equal(await offer.ask(), 'accepted');
  assert.equal(event.prompted, 1);
  assert.equal(offer.available.get(), false, 'the event can be used once');
  assert.equal(await offer.ask(), 'unavailable');
  assert.equal(event.prompted, 1);
});

test('a dismissed question brings the offer back only when the browser makes a new one; installing removes it', async () => {
  const offer = new InstallOffer();
  offer.offer(installEvent('dismissed'));
  assert.equal(await offer.ask(), 'dismissed');
  assert.equal(offer.available.get(), false);
  offer.offer(installEvent('dismissed'));
  assert.equal(offer.available.get(), true);
  offer.installed();
  assert.equal(offer.available.get(), false);
  assert.equal(await offer.ask(), 'unavailable');
});

test('the page reloads only after the open project is saved', async () => {
  let reloads = 0;
  const reload = (): void => {
    reloads++;
  };
  assert.equal(await reloadAfterSaving(undefined, reload), true, 'no project open: nothing to save');
  assert.equal(reloads, 1);
  assert.equal(await reloadAfterSaving(async () => true, reload), true);
  assert.equal(reloads, 2);
  assert.equal(await reloadAfterSaving(async () => false, reload), false, 'a save that did not work keeps the page');
  assert.equal(
    await reloadAfterSaving(async () => {
      throw new Error('the disk is full');
    }, reload),
    false,
    'a save that throws keeps the page too',
  );
  assert.equal(reloads, 2);
});
