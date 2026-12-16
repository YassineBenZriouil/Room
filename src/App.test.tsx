import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { createController, type Controller } from './app/controller';
import { fakeStream, installDevices, installMicrophone } from './audio/fakeMedia';
import { createFakeSession, type FakeSession } from './net/fakeSession';
import { readHash } from './room/code';
import { SimulatedNetwork } from './table/simulated';

const CODE = 'AAAAAAAAAAAAAAAAAAAAAA';
let sessions: FakeSession[] = [];
let controller: Controller | null = null;
const reloadPage = vi.fn();

const session = () => {
  const last = sessions.at(-1);
  if (!last) throw new Error('no session');
  return last;
};
const update = (change: Parameters<FakeSession['update']>[0]) => act(() => session().update(change));

const open = (hash = '') => {
  controller?.dispose();
  history.replaceState(null, '', `/${hash}`);
  controller = createController((options) => {
    const created = createFakeSession(options);
    sessions.push(created);
    return created;
  }, reloadPage);
  render(<App controller={controller} />);
};
const joinAs = async (name: string) => {
  const user = userEvent.setup();
  open(`#${CODE}`);
  await user.type(screen.getByLabelText('Your name'), name);
  await user.click(button('Join without microphone'));
  return user;
};
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  sessions = [];
  reloadPage.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  controller?.dispose();
  controller = null;
});

describe('news about people', () => {
  const sam = { id: 'a', name: 'Sam', connection: 'connected', mic: 'on', quality: null } as const;
  const news = () => document.querySelector('p[aria-live]')?.textContent;
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  afterEach(() => void vi.useRealTimers());

  it('says who came and went, once it has lasted, and not when someone reconnects', async () => {
    await joinAs('Ana');
    vi.useFakeTimers();
    update({ status: 'connected', others: [sam, { ...sam, id: 'b', name: 'Lea' }, { ...sam, id: 'c', name: null }] });
    expect(news()).toBe('');
    await wait(2_000);
    expect(news()).toBe('Sam and Lea joined.');
    await wait(8_000);
    expect(news()).toBe('');
    update({ others: [{ ...sam, connection: 'reconnecting' }, { ...sam, id: 'b', name: 'Lea' }] });
    await wait(3_000);
    expect(news()).toBe('');
    // A refresh: gone and back.
    update({ others: [sam] });
    await wait(1_000);
    update({ others: [sam, { ...sam, id: 'b', name: 'Lea' }] });
    await wait(3_000);
    expect(news()).toBe('');
    update({ others: [sam] });
    await wait(2_000);
    expect(news()).toBe('Lea left.');
  });
});

describe('the privacy page', () => {
  it('opens next to a room, not in place of it', async () => {
    await joinAs('Ana');
    expect(screen.getByRole('link', { name: 'Privacy' })).toMatchObject({ target: '_blank', hash: '#privacy' });
  });

  it('forgets everything on this device', async () => {
    for (const key of ['room.name', 'room.sound', 'room.identities', 'theme']) localStorage.setItem(key, 'light');
    for (const key of ['room.inside', 'room.mic', 'room.table.claim', 'room.table.secrets']) sessionStorage.setItem(key, 'x');
    localStorage.setItem('other-app', 'stays');
    const user = userEvent.setup();
    open('#privacy');
    const system = matchMedia('(prefers-color-scheme: light)').matches;
    document.documentElement.classList.toggle('light', !system);
    await user.click(button('Forget me on this device'));
    expect(Object.keys(localStorage)).toEqual(['other-app']);
    expect(Object.keys(sessionStorage)).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe('Done. This device has forgotten you.');
    expect(document.documentElement.classList.contains('light')).toBe(system);
    expect(screen.getByRole('radio', { name: 'Auto' }).getAttribute('aria-checked')).toBe('true');
  });

  it('makes a tab with a room leave it when another tab forgets', async () => {
    await joinAs('Ana');
    sessionStorage.setItem('room.table.claim', '1');
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'room.forget', newValue: '1' })));
    expect(session().leaveCalls()).toBe(1);
    expect(Object.keys(sessionStorage)).toEqual([]);
    expect(location.hash).toBe('');
    expect(reloadPage).toHaveBeenCalledOnce();
  });
});

describe('the game table', () => {
  it('opens with the room, shares the screen with the call, and closes when I leave', async () => {
    const network = new SimulatedNetwork();
    const link = network.join('ana');
    const user = await joinAs('Ana');
    update({ status: 'connected' });
    expect(screen.queryByRole('heading', { name: 'Play a game' })).toBeNull();
    const changes = vi.spyOn(link, 'subscribe');
    act(() => session().openTable(link));
    await user.click(screen.getByRole('button', { name: /^Quick quiz/ }));
    expect(screen.getByText('Free seat', { selector: 'li:nth-child(2) *' })).toBeTruthy();
    expect(button('Leave')).toBeTruthy();
    expect(changes).toHaveBeenCalledOnce();
    await user.click(button('Leave'));
    expect(screen.queryByRole('heading', { name: 'Quick quiz' })).toBeNull();
    network.stop();
  });
});

describe('screens', () => {
  it('creates a room, then asks for a name', async () => {
    const user = userEvent.setup();
    open();
    await user.click(button('Create a room'));
    expect(readHash(location.hash).kind).toBe('room');
    expect(screen.getByLabelText('Your name')).toBe(document.activeElement);
    expect(sessions).toHaveLength(0);
  });

  it('explains a damaged link', () => {
    open('#nope');
    expect(screen.getByRole('heading', { name: 'This link is damaged' })).toBeTruthy();
    expect(button('Create a room')).toBeTruthy();
  });

  it('checks the name on submit, then joins and remembers it', async () => {
    const user = userEvent.setup();
    open(`#${CODE}`);
    const field = screen.getByLabelText('Your name');
    await user.click(button('Join without microphone'));
    expect(screen.getByRole('alert').textContent).toBe('Enter your name.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    await user.type(field, '  Ana ');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(button('Join without microphone'));
    expect(session().options).toEqual({ code: CODE, name: 'Ana' });
    expect(localStorage.getItem('room.name')).toBe('Ana');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your room' }));
  });

  it('lists people, with me marked, and names as plain text', async () => {
    await joinAs('Ana');
    expect(screen.getByRole('status').textContent).toBe('Connecting');
    update({ status: 'waiting' });
    expect(screen.getByRole('status').textContent).toBe('Waiting for others. Share the link.');
    update({ status: 'connected', others: [{ id: 'a', name: '<b>Sam</b>', connection: 'connected', mic: 'muted', quality: null }, { id: 'b', name: null, connection: 'connected', mic: null, quality: null }] });
    expect(screen.getByRole('status').textContent).toBe('Connected');
    const rows = within(screen.getByRole('list', { name: 'People in the room' })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'AnaListeningYou',
      '<b>Sam</b>Muted',
      'Someone without a nameConnecting',
    ]);
    expect(screen.getByText('3 of 4')).toBeTruthy();
  });

  it('shows a blocked person without hiding the others, and the other-tab note', async () => {
    await joinAs('Ana');
    update({ status: 'connected', others: [{ id: 'a', name: 'Sam', connection: 'connected', mic: 'on', quality: null }], someoneBlocked: true, openInAnotherTab: true });
    // Polite, because it must not interrupt the person who is talking.
    expect(screen.getByText(/^Could not connect directly to someone/).closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.getByText('You also have this room open in another tab.')).toBeTruthy();
  });

  it('copies the link, or shows it selected if the clipboard is blocked', async () => {
    const user = await joinAs('Ana');
    update({ status: 'waiting' });
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce();
    await user.click(button('Copy link'));
    expect(write).toHaveBeenCalledWith(location.href);
    expect(button('Copied')).toBeTruthy();
    write.mockRejectedValueOnce(new Error('blocked'));
    await user.click(button('Copied'));
    const field = screen.getByLabelText<HTMLInputElement>('Room link');
    expect(field.value).toBe(location.href);
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd).toBe(location.href.length);
  });

  it('leaves, and joins again through a new page load', async () => {
    const user = await joinAs('Ana');
    update({ status: 'waiting' });
    await user.click(button('Leave'));
    expect(session().leaveCalls()).toBe(1);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'You left' }));
    await user.click(button('Join again'));
    expect(reloadPage).toHaveBeenCalledOnce();
    open(`#${CODE}`);
    expect(session().options).toEqual({ code: CODE, name: 'Ana' });
  });

  it('offers to try again when the room is full', async () => {
    const user = await joinAs('Ana');
    update({ status: 'full' });
    expect(screen.getByRole('heading', { name: 'This room is full' })).toBeTruthy();
    await user.click(button('Try again'));
    expect(reloadPage).toHaveBeenCalledOnce();
  });

  it.each(['relays', 'timeout'] as const)('keeps the room and tries again without a reload (%s)', async (reason) => {
    const user = await joinAs('Ana');
    update({ status: 'unavailable', reason });
    expect(screen.getByRole('heading', { name: 'Your room' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Room keeps trying by itself.');
    await user.click(button('Try again now'));
    expect(session().retryCalls()).toBe(1);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your room' }));
    expect(reloadPage).not.toHaveBeenCalled();
    expect(sessions).toHaveLength(1);
  });

  it('explains that this browser is offline, without a button that cannot help', async () => {
    await joinAs('Ana');
    update({ status: 'unavailable', reason: 'offline' });
    expect(screen.getByRole('alert').textContent).toContain('This browser is offline.');
    expect(screen.queryByRole('button', { name: 'Try again now' })).toBeNull();
    expect(button('Leave')).toBeTruthy();
  });

  it('starts again when the room could not be set up', async () => {
    const user = await joinAs('Ana');
    update({ status: 'unavailable', reason: 'setup' });
    expect(screen.getByRole('heading', { name: 'Could not connect' })).toBeTruthy();
    await user.click(button('Try again'));
    expect(sessions).toHaveLength(2);
  });

  it('keeps someone who dropped in the list, and the focus where it was', async () => {
    await joinAs('Ana');
    const sam = { id: 'a', name: 'Sam', mic: null, quality: null };
    update({ status: 'connected', others: [{ ...sam, connection: 'connected' }] });
    button('Leave').focus();
    update({ status: 'reconnecting', others: [{ ...sam, connection: 'reconnecting' }] });
    expect(screen.getByText('Sam').parentElement?.textContent).toBe('SamReconnecting');
    expect(screen.getByRole('status').textContent).toBe('Reconnecting. This happens by itself.');
    update({ status: 'reconnecting', reason: 'offline' });
    expect(screen.getByRole('status').textContent).toContain('This browser is offline.');
    expect(document.activeElement).toBe(button('Leave'));
  });

  it('says who cannot hear whom', async () => {
    await joinAs('Ana');
    update({ status: 'connected', gaps: [{ you: false, names: ['Sam', 'Lea'] }] });
    expect(screen.getByText(/^Sam and Lea cannot hear each other\./)).toBeTruthy();
    update({ gaps: [{ you: true, names: ['Sam'] }] });
    expect(screen.getByText(/^You and Sam cannot hear each other\./)).toBeTruthy();
  });

  it('goes straight back in after a refresh, but not after Leave', async () => {
    const user = await joinAs('Ana');
    controller?.dispose();
    open(`#${CODE}`);
    expect(sessions).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: 'Leave' }).at(-1)!);
    open(`#${CODE}`);
    expect(sessions).toHaveLength(2);
  });

  it('joins with the microphone on Enter, then mutes and unmutes with one button', async () => {
    const mine = fakeStream();
    installMicrophone(() => Promise.resolve(mine.stream));
    const user = userEvent.setup();
    open(`#${CODE}`);
    await user.type(screen.getByLabelText('Your name'), 'Ana{Enter}');
    update({ status: 'waiting' });
    await user.click(button('Mute'));
    expect(mine.track.enabled).toBe(false);
    expect(screen.getByText('Muted')).toBeTruthy();
    expect(document.activeElement).toBe(button('Unmute'));
    expect(sessionStorage.getItem('room.mic')).toBe('muted');
    await user.click(button('Unmute'));
    expect(screen.getByText('Microphone on')).toBeTruthy();
    await user.click(button('Leave'));
    expect(mine.track.readyState).toBe('ended');
  });

  it('explains a blocked microphone, and lets the person listen and try again', async () => {
    installMicrophone(() => Promise.reject(new DOMException('', 'NotAllowedError')));
    const user = userEvent.setup();
    open(`#${CODE}`);
    await user.type(screen.getByLabelText('Your name'), 'Ana');
    await user.click(button('Join with microphone'));
    update({ status: 'waiting' });
    expect(screen.getByRole('alert').textContent).toContain('The microphone is blocked.');
    expect(screen.getByText('Listening')).toBeTruthy();
    installMicrophone(() => Promise.resolve(fakeStream().stream));
    await user.click(button('Turn on microphone'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Mute')).toBeTruthy();
  });

  it('keeps sound settings behind one button, and Escape closes them', async () => {
    const user = await joinAs('Ana');
    update({ status: 'connected', others: [{ id: 'sam', name: 'Sam', connection: 'connected', mic: 'on', quality: 'fair' }] });
    expect(screen.getByText('Fair').textContent).toBe('Connection: Fair');
    expect(screen.queryByRole('region', { name: 'Sound settings' })).toBeNull();
    await user.click(button('Sound'));
    expect(button('Sound').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Turn on the microphone to choose a device/)).toBeTruthy();
    const slider = screen.getByRole('slider', { name: 'Volume of Sam' });
    fireEvent.change(slider, { target: { value: '30' } });
    expect(slider.getAttribute('aria-valuetext')).toBe('30%');
    expect(JSON.parse(localStorage.getItem('room.sound') ?? '')).toMatchObject({ volumes: { sam: 0.3 } });
    slider.focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Sound settings' })).toBeNull();
    expect(document.activeElement).toBe(button('Sound'));
  });

  it('switches processing and says when a headset is gone', async () => {
    const devices = installDevices({ microphones: ['headset', 'built-in'] });
    const user = userEvent.setup();
    open(`#${CODE}`);
    await user.type(screen.getByLabelText('Your name'), 'Ana{Enter}');
    update({ status: 'waiting' });
    await user.click(button('Sound'));
    const noise = screen.getByRole('switch', { name: 'Noise suppression' });
    expect(noise.getAttribute('aria-checked')).toBe('true');
    await user.click(noise);
    expect(noise.getAttribute('aria-checked')).toBe('false');
    expect(devices.opened.at(-1)?.getSettings().noiseSuppression).toBe(false);
    await act(async () => devices.unplug('headset'));
    expect(
      await screen.findByText('Label of headset is not connected. Now using Label of built-in.'),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Microphone').value).toBe('built-in');
    await user.click(button('OK'));
    expect(screen.queryByText(/is not connected/)).toBeNull();
    expect(document.activeElement).toBe(button('Sound'));
  });

  it('never shows me as muted while my other tab is live', async () => {
    await joinAs('Ana');
    update({ status: 'waiting', openInAnotherTab: true, liveInAnotherTab: true });
    expect(screen.getByText('On in another tab')).toBeTruthy();
    expect(screen.getByText(/others can hear you there/)).toBeTruthy();
  });

  it('offers a click when the browser blocks sound', async () => {
    const user = await joinAs('Ana');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    update({ status: 'connected', others: [{ id: 'a', name: 'Sam', connection: 'connected', mic: 'on', quality: null }] });
    await act(async () => session().receive([{ peerId: 'p1', personId: 'a', stream: fakeStream().stream }]));
    await user.click(button('Tap to hear the call'));
    expect(screen.queryByRole('button', { name: 'Tap to hear the call' })).toBeNull();
  });
});

describe('on a phone', () => {
  const onPhone = (share: () => Promise<void>) => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const writeText = vi.fn(() => Promise.resolve());
    const shared = vi.fn<(data: ShareData) => Promise<void>>(share);
    const own = { onLine: { value: true }, share: { value: shared }, clipboard: { value: { writeText } } };
    return { shared, writeText, install: () => vi.stubGlobal('navigator', Object.create(navigator, own)) };
  };
  it('opens the share sheet with the link, and says nothing when it is closed again', async () => {
    const phone = onPhone(() => Promise.reject(new DOMException('', 'AbortError')));
    phone.install();
    open(`#${CODE}`);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana' } });
    fireEvent.click(button('Join without microphone'));
    await act(async () => fireEvent.click(button('Share link')));
    expect(phone.shared).toHaveBeenCalledExactlyOnceWith({ title: 'Room', url: location.href });
    expect(phone.writeText).not.toHaveBeenCalled();
    expect(button('Share link')).toBeTruthy();
  });

  it('copies the link when the share sheet does not open', async () => {
    const phone = onPhone(() => Promise.reject(new DOMException('', 'NotAllowedError')));
    phone.install();
    open(`#${CODE}`);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana' } });
    fireEvent.click(button('Join without microphone'));
    await act(async () => fireEvent.click(button('Share link')));
    expect(phone.writeText).toHaveBeenCalledExactlyOnceWith(location.href);
    expect(button('Copied')).toBeTruthy();
  });

  it('says on the first screens that a call needs a connection', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    open();
    expect(screen.getByText('You are offline. A call needs an internet connection.')).toBeTruthy();
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/You are offline/)).toBeNull();
  });

  it('says what happened after the background', async () => {
    await joinAs('Ana');
    update({ status: 'reconnecting', away: 'rejoining' });
    expect(screen.getByRole('status').textContent).toBe('Your device paused Room, so the call stopped. Rejoining by itself.');
    update({ status: 'connected', away: 'back' });
    expect(screen.getByRole('status').textContent).toBe('You are back in the call.');
  });
});
