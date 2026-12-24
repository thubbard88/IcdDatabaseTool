import { describe, expect, it, vi } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { Sidebar } from '../src/extension/sidebar';

type Item = { id: string; command?: { command: string; arguments: unknown[] }; collapsibleState: number };

describe('side bar provider', () => {
  const make = () => {
    const sidebar = new Sidebar(async () => sampleProject());
    const reveal = vi.fn(async () => undefined);
    sidebar.view = { reveal } as never;
    return { sidebar, reveal };
  };
  const down = async (s: InstanceType<typeof Sidebar>, ...labels: string[]) => {
    let node = undefined as Awaited<ReturnType<typeof s.getChildren>>[number] | undefined;
    for (const l of labels) node = (await s.getChildren(node)).find((n) => n.label === l)!;
    return node!;
  };

  it('gives items their ID, and runs the command that opens and selects the item', async () => {
    const { sidebar } = make();
    const message = await down(sidebar, 'Buses', 'CAN-A', 'AirData_Status');
    const item = sidebar.getTreeItem(message) as unknown as Item;
    expect(item.id).toBe(message.id);
    expect(item.collapsibleState).toBe(1);
    expect(item.command!.command).toBe('icdWorkbench.openItem');
    expect(item.command!.arguments.slice(0, 3)).toEqual([message.id, 'messages', 'ICD-MSG-0142']);
  });

  it('finds the parent of an item by ID, also after a refresh made new items', async () => {
    const { sidebar } = make();
    const bus = await down(sidebar, 'Buses', 'CAN-A');
    const signal = await down(sidebar, 'Buses', 'CAN-A', 'AirData_Status', '[Mach]');
    expect(sidebar.getParent(signal)!.label).toBe('AirData_Status');
    expect(sidebar.getParent(sidebar.getParent(signal)!)!.id).toBe(bus.id);
    expect(sidebar.getParent(bus)!.label).toBe('Buses');
    expect(sidebar.getParent(sidebar.getParent(bus)!)).toBeUndefined();
    sidebar.refresh();
    const again = await down(sidebar, 'Buses', 'CAN-A', 'AirData_Status', '[Mach]');
    expect(again).not.toBe(signal);
    expect(sidebar.getParent(signal)!.id).toBe(sidebar.getParent(again)!.id);
  });

  it('selects, focuses and opens an item with children; one without is selected and focused only', async () => {
    const { sidebar, reveal } = make();
    const message = await down(sidebar, 'Buses', 'CAN-A', 'AirData_Status');
    await sidebar.show(message.id);
    expect(reveal).toHaveBeenLastCalledWith(message, { select: true, focus: true, expand: true });
    const leaf = await down(sidebar, 'Screens', 'Routing');
    await sidebar.show(leaf.id);
    expect(reveal).toHaveBeenLastCalledWith(leaf, { select: true, focus: true, expand: false });
    await sidebar.show('not-there');
    expect(reveal).toHaveBeenCalledTimes(2);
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
    await sidebar.select('signals/sig:ICD-SIG-0000');
    await sidebar.select('nowhere');
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});
