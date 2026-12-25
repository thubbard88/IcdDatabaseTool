import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY, type Memory } from '../src/extension/explorerMemory';
import { indexFindings } from '../src/extension/explorerFindings';
import { sampleProject } from '../src/webview/model/sample';
import { named } from '../src/storage/names';
import { Sidebar } from '../src/extension/sidebar';

type Item = { id: string; command?: { command: string; arguments: unknown[] }; collapsibleState: number };

describe('side bar provider', () => {
  const make = () => {
    const sidebar = new Sidebar(async () => sampleProject());
    const view = { visible: true, selection: [] as { id: string }[], reveal: undefined as unknown };
    const reveal = vi.fn(async (node?: { id: string }) => { view.selection = node ? [node] : []; });
    view.reveal = reveal;
    sidebar.view = view as never;
    return { sidebar, reveal, view };
  };
  const down = async (s: InstanceType<typeof Sidebar>, ...labels: string[]) => {
    let node = undefined as Awaited<ReturnType<typeof s.getChildren>>[number] | undefined;
    for (const l of labels) node = (await s.getChildren(node)).find((n) => n.label === l)!;
    return node!;
  };

  it('gives items their ID, and runs the command that opens and selects the item', async () => {
    const { sidebar } = make();
    const message = await down(sidebar, 'Physical architecture', 'Buses', 'CAN-A', 'AirData_Status');
    const item = sidebar.getTreeItem(message) as unknown as Item;
    expect(item.id).toBe(message.id);
    expect(item.collapsibleState).toBe(1);
    expect(item.command!.command).toBe('icdWorkbench.openItem');
    expect(item.command!.arguments.slice(0, 3)).toEqual([message.id, 'messages', 'ICD-MSG-0142']);
  });

  it('finds the parent of an item by ID, also after a refresh made new items', async () => {
    const { sidebar } = make();
    const bus = await down(sidebar, 'Physical architecture', 'Buses', 'CAN-A');
    const signal = await down(sidebar, 'Physical architecture', 'Buses', 'CAN-A', 'AirData_Status', '[Mach]');
    expect(sidebar.getParent(signal)!.label).toBe('AirData_Status');
    expect(sidebar.getParent(sidebar.getParent(signal)!)!.id).toBe(bus.id);
    expect(sidebar.getParent(bus)!.label).toBe('Buses');
    expect(sidebar.getParent(sidebar.getParent(bus)!)!.label).toBe('Physical architecture');
    sidebar.refresh();
    const again = await down(sidebar, 'Physical architecture', 'Buses', 'CAN-A', 'AirData_Status', '[Mach]');
    expect(again).not.toBe(signal);
    expect(sidebar.getParent(signal)!.id).toBe(sidebar.getParent(again)!.id);
  });

  it('selects, focuses and opens an item with children; one without is selected and focused only', async () => {
    const { sidebar, reveal } = make();
    const message = await down(sidebar, 'Physical architecture', 'Buses', 'CAN-A', 'AirData_Status');
    await sidebar.show(message.id);
    expect(reveal).toHaveBeenLastCalledWith(message, { select: true, focus: true, expand: true });
    const leaf = await down(sidebar, 'Screens', 'Define', 'Routing');
    await sidebar.show(leaf.id);
    expect(reveal).toHaveBeenLastCalledWith(leaf, { select: true, focus: true, expand: false });
    await sidebar.show('not-there');
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  describe('pinned, recent and the checks', () => {
    afterEach(() => vi.useRealTimers());
    const stored = () => {
      let memory: Memory = EMPTY;
      return { read: () => memory, write: (m: Memory) => { memory = m; } };
    };

    it('shows the tree at once and runs the checks once for a revision, after it, and badges the view', async () => {
      vi.useFakeTimers();
      const project = sampleProject();
      const check = vi.fn(indexFindings);
      const sidebar = new Sidebar(async () => project, stored(), (p) => check(named(p)));
      const view = { badge: undefined as unknown, reveal: vi.fn() };
      sidebar.view = view as never;
      const first = await sidebar.getChildren();
      expect(check).not.toHaveBeenCalled();
      expect(first.some((n) => n.counts)).toBe(false);
      await sidebar.getChildren();
      await vi.advanceTimersByTimeAsync(1000);
      expect(check).toHaveBeenCalledTimes(1);
      expect(view.badge).toMatchObject({ value: expect.any(Number) });
      const again = await sidebar.getChildren();
      expect(again.find((n) => n.id === 'analysis')!.counts).toBeTruthy();
      await vi.advanceTimersByTimeAsync(1000);
      expect(check).toHaveBeenCalledTimes(1);
      // A saved revision is a new project object: the checks are run for it.
      const next = { ...project };
      const second = new Sidebar(async () => next, stored(), (p) => check(named(p)));
      await second.getChildren();
      await vi.advanceTimersByTimeAsync(1000);
      expect(check).toHaveBeenCalledTimes(2);
    });

    it('keeps the checks from breaking the tree, and says what an item is to the menus', async () => {
      vi.useFakeTimers();
      const sidebar = new Sidebar(async () => sampleProject(), stored(), () => { throw new Error('no'); });
      const top = await sidebar.getChildren();
      await vi.advanceTimersByTimeAsync(1000);
      expect((await sidebar.getChildren()).length).toBe(top.length);
      const device = await down(sidebar, 'Physical architecture', 'Devices', 'ADC-1');
      expect((sidebar.getTreeItem(device) as unknown as { contextValue: string }).contextValue).toBe(' record kind-device unpinned ');
      const heading = await down(sidebar, 'Physical architecture', 'Devices');
      expect((sidebar.getTreeItem(heading) as unknown as { contextValue: string }).contextValue).toBe(' heading kind-device ');
    });

    it('pins, lists and unpins by record, and draws the tree again for a recent item', async () => {
      const memory = stored();
      const sidebar = new Sidebar(async () => sampleProject(), memory);
      const device = await down(sidebar, 'Physical architecture', 'Devices', 'ADC-1');
      sidebar.pin(device.ref!);
      let tree = await sidebar.getChildren();
      expect(tree.find((n) => n.id === 'pinned')!.children!().map((n) => n.label)).toEqual(['ADC-1']);
      expect((sidebar.getTreeItem(tree.find((n) => n.id === 'pinned')!.children!()[0]) as unknown as { contextValue: string }).contextValue).toContain(' pinned ');
      const changed = vi.fn();
      sidebar.onDidChangeTreeData(changed);
      sidebar.opened(device.ref!);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(memory.read().recent).toEqual([device.ref]);
      tree = await sidebar.getChildren();
      expect(tree.find((n) => n.id === 'recent')).toBeTruthy();
      sidebar.unpin(device.ref!);
      sidebar.clearRecent();
      expect((await sidebar.getChildren()).some((n) => n.id === 'pinned' || n.id === 'recent')).toBe(false);
    });
  });

  it('selects an item that was never opened, without taking the focus, and nothing when there is none', async () => {
    const { sidebar, reveal } = make();
    const can = sampleProject().buses.find((b) => b.name === 'CAN-A')!;
    await sidebar.select(`buses/bus:${can.id}/msg:ICD-MSG-0142`);
    expect(reveal).toHaveBeenCalledTimes(1);
    const [node, how] = reveal.mock.calls[0] as unknown as [{ id: string; label: string }, object];
    expect(node.label).toBe('AirData_Status');
    expect(how).toEqual({ select: true, focus: false, expand: false });
    expect(sidebar.getParent(node as never)!.label).toBe('CAN-A');
    // A port is reached through its device, and a signal through the group that holds its heading.
    const fcc = sampleProject().devices.find((d) => d.id === 'FCC-A')!;
    await sidebar.select(`devices/dev:${fcc.uid ?? fcc.id}/port:CAN1`);
    expect((reveal.mock.calls[1] as unknown as [{ label: string }])[0].label).toBe('CAN1');
    await sidebar.select('signals/sig:ICD-SIG-0611');
    expect((reveal.mock.calls[2] as unknown as [{ label: string }])[0].label).toBe('[Calibrated Airspeed]');
    await sidebar.select('signals/sig:ICD-SIG-0000');
    await sidebar.select('nowhere');
    expect(reveal).toHaveBeenCalledTimes(3);
  });

  describe('when the editor draws the tree again while an item is selected', () => {
    const MACH = 'signals/sig:ICD-SIG-0613';
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('selects it again until it is selected', async () => {
      const { sidebar, reveal, view } = make();
      // Once without a word, and once with an error.
      reveal.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => { throw new Error('Cannot resolve tree item'); });
      const asked = sidebar.select(MACH);
      await vi.runAllTimersAsync();
      await asked;
      expect(reveal).toHaveBeenCalledTimes(3);
      expect(view.selection.map((n) => n.id)).toEqual([MACH]);
    });

    it('leaves alone what the user has selected or closed meanwhile, and what was asked for later', async () => {
      for (const meanwhile of ['selects', 'closes', 'asks'] as const) {
        const { sidebar, reveal, view } = make();
        reveal.mockImplementationOnce(async () => undefined);
        const asked = sidebar.select(MACH);
        await vi.advanceTimersByTimeAsync(100);
        expect(reveal).toHaveBeenCalledTimes(1);
        if (meanwhile === 'selects') view.selection = [{ id: 'devices' }];
        if (meanwhile === 'closes') view.visible = false;
        if (meanwhile === 'asks') await sidebar.select('signals/sig:ICD-SIG-0611');
        await vi.runAllTimersAsync();
        await asked;
        expect(reveal, meanwhile).toHaveBeenCalledTimes(meanwhile === 'asks' ? 2 : 1);
        expect(view.selection.map((n) => n.id), meanwhile).toEqual(meanwhile === 'selects' ? ['devices'] : meanwhile === 'asks' ? ['signals/sig:ICD-SIG-0611'] : []);
      }
    });

    it('gives up after a few tries, and then says what went wrong', async () => {
      const { sidebar, reveal } = make();
      reveal.mockImplementation(async () => { throw new Error('Cannot resolve tree item'); });
      const asked = expect(sidebar.select(MACH)).rejects.toThrow('Cannot resolve');
      await vi.runAllTimersAsync();
      await asked;
      expect(reveal).toHaveBeenCalledTimes(5);
    });
  });
});

describe('the menus in package.json', () => {
  const manifest = JSON.parse(readFileSync(`${process.cwd()}/package.json`, 'utf8')) as { contributes: { commands: { command: string }[]; menus: Record<string, { command: string; when?: string; group?: string }[]> } };
  const menu = manifest.contributes.menus['view/item/context'];
  const down = async (s: InstanceType<typeof Sidebar>, ...labels: string[]) => {
    let node = undefined as Awaited<ReturnType<typeof s.getChildren>>[number] | undefined;
    for (const l of labels) node = (await s.getChildren(node)).find((n) => n.label === l)!;
    return node!;
  };
  /** The commands the menu offers for an item, by what its context value says, as the editor works it out. */
  const offered = (contextValue: string) => menu.filter((m) => {
    const asked = [...(m.when ?? '').matchAll(/viewItem =~ \/(.*?)\/(?: &&|$)/g)].map((x) => new RegExp(x[1]));
    return asked.length > 0 && asked.every((r) => r.test(contextValue));
  }).map((m) => m.command.replace('icdWorkbench.', ''));

  it('has every command it offers, hidden from the palette, and the search button in the title bar', () => {
    const declared = manifest.contributes.commands.map((c) => c.command);
    for (const m of menu) expect(declared, m.command).toContain(m.command);
    const hidden = manifest.contributes.menus.commandPalette.filter((m) => m.when === 'false').map((m) => m.command);
    for (const m of menu) expect(hidden, m.command).toContain(m.command);
    expect(manifest.contributes.menus['view/title'].some((m) => m.command === 'icdWorkbench.findObject' && m.when === 'view == icdWorkbench.explorer')).toBe(true);
  });

  it('offers each kind of item what the workbench can do for it, and nothing more', async () => {
    const sidebar = new Sidebar(async () => sampleProject());
    const item = async (...labels: string[]) => (sidebar.getTreeItem(await down(sidebar, ...labels)) as unknown as { contextValue: string }).contextValue;
    expect(offered(await item('Physical architecture', 'Devices', 'ADC-1')).sort()).toEqual(['addRecord', 'deleteRecord', 'pin', 'quickRecord']);
    expect(offered(await item('Physical architecture', 'Buses', 'CAN-A')).sort()).toEqual(['addRecord', 'pin', 'quickRecord']);
    expect(offered(await item('Logical architecture', 'Messages', 'Air data', 'AirData_Status')).sort()).toEqual(['addRecord', 'deleteRecord', 'editRecord', 'pin', 'quickRecord']);
    expect(offered(await item('Physical architecture', 'Devices')).sort()).toEqual(['addRecord', 'quickRecord']);
    expect(offered(await item('Screens', 'Define', 'Routing'))).toEqual([]);
    const mark = { ...sampleProject() };
    const pinned = new Sidebar(async () => mark, { read: () => ({ pinned: [{ kind: 'bus', id: sampleProject().buses[0].id }], recent: [{ kind: 'bus', id: sampleProject().buses[0].id }] }), write: () => undefined });
    const top = await pinned.getChildren();
    const inside = await pinned.getChildren(top.find((n) => n.id === 'pinned'));
    const value = (pinned.getTreeItem(inside[0]) as unknown as { contextValue: string }).contextValue;
    expect(offered(value)).toContain('unpin');
    expect(offered(value)).not.toContain('pin');
    expect(offered((pinned.getTreeItem(top.find((n) => n.id === 'recent')!) as unknown as { contextValue: string }).contextValue)).toEqual(['clearRecent']);
  });
});
