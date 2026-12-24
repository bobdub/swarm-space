/** The builder panel's App Store tab: add, open as link or embed, permissions. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { arrayBufferToBase64, computeUserId } from '@/lib/crypto';

const auth = vi.hoisted(() => ({ user: null as { id: string; publicKey: string } | null, key: null as string | null }));
const store = vi.hoisted(() => ({ project: null as unknown }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => auth.user, getCachedPrivateKey: async () => auth.key }));
vi.mock('@/lib/projects', () => ({ getProject: async () => store.project }));
vi.mock('@/lib/remix/projectAppsBridge', () => ({ watchProjectApps: () => () => {} }));
vi.mock('@/lib/world/landOwnerName', () => ({ useLandOwnerName: (id: string) => (id === 'guest-1' ? 'Mira' : undefined) }));
vi.mock('@/components/brain/builder/BuilderOptionsPanel', () => ({ BuilderOptionsPanel: () => null }));
vi.mock('@/components/brain/builder/ToolPurchaseCard', () => ({ ToolPurchaseCard: () => null }));
vi.mock('@/components/remix/LabTab', () => ({ LabTab: () => null }));
vi.mock('@/lib/world/toolPurchases', () => ({ ownsTool: async () => false, TOOL_PURCHASE_EVENT: 'tool-purchase' }));
vi.mock('@/lib/remix/mintedPrefabsStore', () => ({ subscribeMintedPrefabs: () => () => {} }));
vi.mock('@/lib/brain/toolMintStore', () => ({ subscribeForgedTools: () => () => {} }));

import { BuilderInventory } from '@/components/brain/builder/BuilderInventory';
import { _resetProjectAppsForTest, listAppEditors } from '@/lib/remix/projectAppsStore';
import type { UseBrainBuilder } from '@/lib/brain/useBrainBuilder';

const builder = { selectPrefab: vi.fn(), selectedPrefabId: null } as unknown as UseBrainBuilder;
const onClose = vi.fn();
const openTab = () => {
  render(<BuilderInventory open builder={builder} onClose={onClose} projectId="p1" />);
  fireEvent.click(screen.getByTestId('inventory-section-apps'));
};
let ownerId = '';

async function addApp(name: string, url: string, mode: 'Link' | 'Embed') {
  fireEvent.click(await screen.findByTestId('app-store-new'));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value: url } });
  fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${mode}`) }));
  fireEvent.click(screen.getByRole('button', { name: 'Add to App Store' }));
  await screen.findByText(name);
}

beforeEach(async () => {
  onClose.mockClear();
  _resetProjectAppsForTest();
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  ownerId = await computeUserId(publicKey);
  auth.user = { id: ownerId, publicKey };
  auth.key = arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  store.project = { id: 'p1', owner: ownerId, members: [ownerId, 'guest-1'] };
});

describe('App Store tab', () => {
  it('is only in project Brains', () => {
    render(<BuilderInventory open builder={builder} onClose={onClose} />);
    expect(screen.queryByTestId('inventory-section-apps')).toBeNull();
  });

  it('opens a link in a new tab and an embed in the panel, with Esc stepping back', async () => {
    openTab();
    await addApp('Portfolio', 'example.com', 'Link');
    await addApp('Game', 'https://game.example.com', 'Embed');
    const link = screen.getByRole('link', { name: 'Open link' });
    expect(link.getAttribute('href')).toBe('https://example.com/');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(document.querySelector('iframe')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open here' }));
    const frame = screen.getByTitle('Game');
    expect(frame.getAttribute('src')).toBe('https://game.example.com/');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toMatch(/same-origin|escape-sandbox|top-navigation/);
    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByTitle('Game')).toBe(frame);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTitle('Game')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('explains a bad address and removes an app after asking', async () => {
    openTab();
    fireEvent.click(await screen.findByTestId('app-store-new'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Web address'), { target: { value: 'http://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to App Store' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/https/);
    fireEvent.change(screen.getByLabelText('Web address'), { target: { value: 'https://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to App Store' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove X' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByTestId('app-store-empty');
  });

  it('lets the owner switch a member on and off', async () => {
    openTab();
    fireEvent.click(await screen.findByTestId('app-store-people'));
    const toggle = screen.getByRole('switch', { name: 'Mira can add apps' });
    fireEvent.click(toggle);
    await waitFor(() => expect(listAppEditors('p1', ownerId)).toEqual(['guest-1']));
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(toggle);
    await waitFor(() => expect(listAppEditors('p1', ownerId)).toEqual([]));
  });

  it('shows no add button to someone without permission', async () => {
    store.project = { id: 'p1', owner: 'someone-else', members: ['someone-else', ownerId] };
    openTab();
    await screen.findByTestId('app-store-empty');
    expect(screen.queryByTestId('app-store-new')).toBeNull();
    expect(screen.queryByTestId('app-store-people')).toBeNull();
  });
});
