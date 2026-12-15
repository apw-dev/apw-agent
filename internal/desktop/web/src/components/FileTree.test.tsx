import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import { parseUnifiedDiff } from '../lib/diff';
import { FileTree } from './FileTree';
import { ReviewPanel } from './ReviewPanel';

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setupAppFileMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    if (rawUrl.endsWith('/api/status')) {
      return new Response(
        JSON.stringify({
          version: '0.2.0',
          daemon_running: true,
          workspace: 'D:/repo',
          trusted: true,
        }),
        { status: 200 }
      );
    }
    if (rawUrl.endsWith('/api/models')) {
      return new Response(JSON.stringify({ architect: 'gpt', reflex: 'gpt', providers: [] }), { status: 200 });
    }
    if (rawUrl.endsWith('/api/agents')) {
      return new Response(
        JSON.stringify({ agents: [{ id: 'ceo', name: 'CEO Orchestrator', is_lead: true }], lead_agent_id: 'ceo' }),
        { status: 200 }
      );
    }
    if (rawUrl.endsWith('/api/sessions')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (rawUrl.endsWith('/api/approvals')) {
      return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
    }
    if (rawUrl.endsWith('/api/terminal')) {
      return new Response(JSON.stringify({ workspace: 'D:/repo', scripts: [], sessions: [], active_ports: [] }), {
        status: 200,
      });
    }
    if (rawUrl.endsWith('/api/mcp')) {
      return new Response(
        JSON.stringify({
          running: false,
          port: 0,
          configured_port: 18790,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: false,
          token: '',
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
        }),
        { status: 200 }
      );
    }
    if (rawUrl.endsWith('/v1/tasks')) {
      return new Response(JSON.stringify({ tasks: [] }), { status: 200 });
    }
    return handler(rawUrl, init);
  });
}

describe('FileTree, context menu, and file viewer', () => {
  const originalWindowGo = window.go;
  const originalWindowRuntime = window.runtime;
  const originalClipboard = navigator.clipboard;
  const originalInnerWidth = window.innerWidth;
  const originalInnerHeight = window.innerHeight;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.go = originalWindowGo;
    window.runtime = originalWindowRuntime;
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
    });
    Object.defineProperty(window, 'innerWidth', {
      value: originalInnerWidth,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: originalInnerHeight,
      configurable: true,
      writable: true,
    });
  });

  it('nests folders, sorts folders before files by name, shows counts, and collapses deeper folders by default', () => {
    render(
      <FileTree
        lang="en"
        files={[
          'z-root.md',
          'a-root.ts',
          'src/utils/math.ts',
          'src/components/deep/Widget.tsx',
          'src/components/Button.tsx',
          'src/App.tsx',
          'docs/guide.md',
        ]}
        onSelectFile={vi.fn()}
      />
    );

    const tree = screen.getByRole('tree');
    const items = within(tree).getAllByRole('treeitem');

    // Top-level dirs (docs, src) are expanded by default; deeper dirs (src/components, src/utils) are collapsed by default.
    const labels = items.map((el) => el.getAttribute('data-dir-path') || el.getAttribute('data-file-path'));
    expect(labels).toEqual([
      'docs',
      'docs/guide.md',
      'src',
      'src/components',
      'src/utils',
      'src/App.tsx',
      'a-root.ts',
      'z-root.md',
    ]);

    const docsRow = items[0];
    expect(docsRow).toHaveAttribute('aria-expanded', 'true');
    expect(within(docsRow).getByTestId('tree-dir-count')).toHaveTextContent('1');

    const srcRow = items[2];
    expect(srcRow).toHaveAttribute('aria-expanded', 'true');
    expect(within(srcRow).getByTestId('tree-dir-count')).toHaveTextContent('4');

    const componentsRow = items[3];
    expect(componentsRow).toHaveAttribute('aria-expanded', 'false');
    expect(within(componentsRow).getByTestId('tree-dir-count')).toHaveTextContent('2');
    expect(screen.queryByText('Button.tsx')).not.toBeInTheDocument();

    // Expanding src/components reveals Button.tsx and collapsed deep subfolder
    fireEvent.click(componentsRow);
    expect(componentsRow).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Button.tsx')).toBeInTheDocument();
    expect(screen.queryByText('Widget.tsx')).not.toBeInTheDocument();

    // Expanding src/components/deep reveals Widget.tsx
    const deepRow = document.querySelector('[data-dir-path="src/components/deep"]') as HTMLElement;
    expect(deepRow).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(deepRow);
    expect(screen.getByText('Widget.tsx')).toBeInTheDocument();

    // Collapsing top-level src hides its descendants
    fireEvent.click(srcRow);
    expect(srcRow).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('App.tsx')).not.toBeInTheDocument();
    expect(screen.queryByText('Button.tsx')).not.toBeInTheDocument();
  });

  it('reaches more than 120 files (and stays usable up to 2500 files) without truncation', () => {
    const files150 = Array.from({ length: 150 }, (_, i) => `file-${String(i).padStart(3, '0')}.ts`);
    const onSelectFile = vi.fn();

    const { rerender } = render(
      <ReviewPanel
        lang="en"
        status={null}
        job={null}
        approvals={null}
        repoFiles={files150}
        selectedFilePath=""
        selectedFileContent=""
        onSelectFile={onSelectFile}
        onRefreshFiles={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onVerifyProject={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onDecideApproval={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('inspector-files-tab'));

    const lastFileRow = screen.getByText('file-149.ts').closest('[role="treeitem"]') as HTMLElement;
    expect(lastFileRow).toBeInTheDocument();
    expect(screen.getAllByTestId('tree-file-row')).toHaveLength(150);

    fireEvent.click(lastFileRow);
    expect(onSelectFile).toHaveBeenCalledWith('file-149.ts');

    // Tree uses available panel height rather than max-h-52
    const treeScroll = screen.getByTestId('file-tree-list');
    expect(treeScroll.className).not.toContain('max-h-52');
    expect(screen.getByTestId('file-tree-pane').className).not.toContain('max-h-52');

    // Also verifies 2500 files remain usable and filterable
    const files2500 = Array.from(
      { length: 2500 },
      (_, i) => `pkg-${String(Math.floor(i / 50)).padStart(2, '0')}/item-${String(i).padStart(4, '0')}.ts`
    );
    rerender(
      <ReviewPanel
        lang="en"
        status={null}
        job={null}
        approvals={null}
        repoFiles={files2500}
        selectedFilePath=""
        selectedFileContent=""
        onSelectFile={onSelectFile}
        onRefreshFiles={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onVerifyProject={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onDecideApproval={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId('file-tree-filter'), { target: { value: 'item-2499' } });
    expect(screen.getByText('item-2499.ts')).toBeInTheDocument();
  });

  it('filters across nested folders, expands matches, and renders bilingual no-match empty state', () => {
    const { rerender } = render(
      <FileTree
        lang="en"
        files={[
          'src/App.tsx',
          'src/components/nested/SpecialWidget.tsx',
          'internal/desktop/files.go',
        ]}
        onSelectFile={vi.fn()}
      />
    );

    // Nested folder collapsed initially
    expect(screen.queryByText('SpecialWidget.tsx')).not.toBeInTheDocument();

    const filterInput = screen.getByTestId('file-tree-filter');
    fireEvent.change(filterInput, { target: { value: 'special' } });

    expect(screen.getByText('SpecialWidget.tsx')).toBeInTheDocument();
    expect(screen.queryByText('App.tsx')).not.toBeInTheDocument();
    expect(screen.queryByText('files.go')).not.toBeInTheDocument();

    const nestedDir = document.querySelector('[data-dir-path="src/components/nested"]') as HTMLElement;
    expect(nestedDir).toHaveAttribute('aria-expanded', 'true');

    // No matches in English
    fireEvent.change(filterInput, { target: { value: 'does-not-exist-xyz' } });
    expect(screen.getByTestId('file-tree-empty')).toHaveTextContent('No files match your filter.');

    // No matches in Thai
    rerender(
      <FileTree
        lang="th"
        files={[
          'src/App.tsx',
          'src/components/nested/SpecialWidget.tsx',
          'internal/desktop/files.go',
        ]}
        onSelectFile={vi.fn()}
      />
    );
    expect(screen.getByTestId('file-tree-empty')).toHaveTextContent('ไม่พบไฟล์ที่ตรงกับคำค้นหา');

    // Clearing filter restores collapsed state for deeper dirs
    fireEvent.change(filterInput, { target: { value: '' } });
    expect(screen.getByText('App.tsx')).toBeInTheDocument();
    expect(screen.queryByText('SpecialWidget.tsx')).not.toBeInTheDocument();
  });

  it('expands ancestors when opening a nested file from elsewhere and displays +added/-deleted diff counts', () => {
    const rawDiff = [
      'diff --git a/src/components/deep/Widget.tsx b/src/components/deep/Widget.tsx',
      '--- a/src/components/deep/Widget.tsx',
      '+++ b/src/components/deep/Widget.tsx',
      '@@ -1,2 +1,3 @@',
      '-const oldVal = 1;',
      '+const newVal = 2;',
      '+const extra = 3;',
    ].join('\n');
    const diffFiles = parseUnifiedDiff(rawDiff, ['src/components/deep/Widget.tsx', 'src/unchanged.ts']);

    const { rerender } = render(
      <FileTree
        lang="en"
        files={['src/App.tsx', 'src/unchanged.ts', 'src/components/deep/Widget.tsx']}
        diffFiles={diffFiles}
        selectedFilePath=""
        onSelectFile={vi.fn()}
      />
    );

    expect(screen.queryByText('Widget.tsx')).not.toBeInTheDocument();

    // Unchanged fallback-only file does not display +0 -0
    const unchangedRow = document.querySelector('[data-file-path="src/unchanged.ts"]') as HTMLElement;
    expect(within(unchangedRow).queryByTestId('tree-diff-badge')).not.toBeInTheDocument();

    // Opening a deeply nested file from outside expands its ancestor directories
    rerender(
      <FileTree
        lang="en"
        files={['src/App.tsx', 'src/unchanged.ts', 'src/components/deep/Widget.tsx']}
        diffFiles={diffFiles}
        selectedFilePath="src/components/deep/Widget.tsx"
        openSeq={1}
        onSelectFile={vi.fn()}
      />
    );

    const widgetRow = document.querySelector('[data-file-path="src/components/deep/Widget.tsx"]') as HTMLElement;
    expect(widgetRow).toBeInTheDocument();
    expect(widgetRow).toHaveAttribute('aria-selected', 'true');
    expect(within(widgetRow).getByTestId('tree-diff-badge')).toHaveTextContent('+2');
    expect(within(widgetRow).getByTestId('tree-diff-badge')).toHaveTextContent('-1');
  });

  it('supports keyboard navigation, Shift+F10, and ContextMenu key on tree items', () => {
    const onSelectFile = vi.fn();
    render(
      <FileTree
        lang="en"
        files={['src/App.tsx', 'src/components/Button.tsx', 'README.md']}
        onSelectFile={onSelectFile}
      />
    );

    const srcRow = document.querySelector('[data-dir-path="src"]') as HTMLElement;
    const compRow = document.querySelector('[data-dir-path="src/components"]') as HTMLElement;
    srcRow.focus();

    // ArrowDown moves to src/components
    fireEvent.keyDown(srcRow, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(compRow);

    // ArrowRight expands collapsed folder src/components
    expect(compRow).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(compRow, { key: 'ArrowRight' });
    expect(compRow).toHaveAttribute('aria-expanded', 'true');

    // ArrowRight on expanded folder moves to first child Button.tsx
    fireEvent.keyDown(compRow, { key: 'ArrowRight' });
    const buttonRow = document.querySelector('[data-file-path="src/components/Button.tsx"]') as HTMLElement;
    expect(document.activeElement).toBe(buttonRow);

    // Enter opens focused file
    fireEvent.keyDown(buttonRow, { key: 'Enter' });
    expect(onSelectFile).toHaveBeenCalledWith('src/components/Button.tsx');

    // Shift+F10 opens context menu for focused file
    fireEvent.keyDown(buttonRow, { key: 'F10', shiftKey: true });
    expect(screen.getByTestId('file-tree-context-menu')).toBeInTheDocument();

    // Escape closes menu and returns focus to the tree row
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // ContextMenu key also opens menu
    fireEvent.keyDown(buttonRow, { key: 'ContextMenu' });
    expect(screen.getByTestId('file-tree-context-menu')).toBeInTheDocument();

    // ArrowLeft from file moves to parent folder
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(buttonRow, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(compRow);
  });

  it('shows context menu on files and folders, hides Show in Explorer outside desktop shell, calls revealInExplorer inside shell, and suppresses native menu only on tree rows', async () => {
    const onSelectFile = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <FileTree
        lang="en"
        files={['src/App.tsx', 'src/components/Button.tsx']}
        onSelectFile={onSelectFile}
      />
    );

    // 1. Native context menu is NOT suppressed outside tree rows (e.g. filter input)
    const filterInput = screen.getByTestId('file-tree-filter');
    const inputEvt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
    fireEvent(filterInput, inputEvt);
    expect(inputEvt.defaultPrevented).toBe(false);
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // 2. Outside desktop shell: file context menu has Open, Copy path, Copy name, and NO Show in Explorer
    const appFileRow = document.querySelector('[data-file-path="src/App.tsx"]') as HTMLElement;
    const fileCtxEvt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 });
    fireEvent(appFileRow, fileCtxEvt);
    expect(fileCtxEvt.defaultPrevented).toBe(true);

    const menu = screen.getByTestId('file-tree-context-menu');
    expect(within(menu).getByRole('menuitem', { name: 'Open' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Copy path' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Copy name' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Show in Explorer' })).not.toBeInTheDocument();

    // Action: Open calls onSelectFile and closes menu
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open' }));
    expect(onSelectFile).toHaveBeenCalledWith('src/App.tsx');
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // Action: Copy path copies workspace-relative path and closes menu
    fireEvent.contextMenu(appFileRow, { clientX: 50, clientY: 60 });
    fireEvent.click(within(screen.getByTestId('file-tree-context-menu')).getByRole('menuitem', { name: 'Copy path' }));
    expect(writeText).toHaveBeenLastCalledWith('src/App.tsx');
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // Action: Copy name copies basename and closes menu
    fireEvent.contextMenu(appFileRow, { clientX: 50, clientY: 60 });
    fireEvent.click(within(screen.getByTestId('file-tree-context-menu')).getByRole('menuitem', { name: 'Copy name' }));
    expect(writeText).toHaveBeenLastCalledWith('App.tsx');
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // 3. Inside desktop shell: Show in Explorer appears for both files and folders and passes relative path
    const revealSpy = vi.fn().mockResolvedValue(undefined);
    window.runtime = { BrowserOpenURL: vi.fn() };
    window.go = {
      main: {
        App: {
          ChooseWorkspace: vi.fn().mockResolvedValue(undefined),
          OpenWorkspace: vi.fn().mockResolvedValue(undefined),
          SetTheme: vi.fn().mockResolvedValue(undefined),
          RevealInExplorer: revealSpy,
        },
      },
    };

    fireEvent.contextMenu(appFileRow, { clientX: 50, clientY: 60 });
    const fileMenuInShell = screen.getByTestId('file-tree-context-menu');
    const showFileBtn = within(fileMenuInShell).getByRole('menuitem', { name: 'Show in Explorer' });
    fireEvent.click(showFileBtn);
    await waitFor(() => {
      expect(revealSpy).toHaveBeenCalledWith('src/App.tsx');
    });
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // Folder context menu: no "Open", has "Show in Explorer", "Copy path", "Copy name"
    const compDirRow = document.querySelector('[data-dir-path="src/components"]') as HTMLElement;
    fireEvent.contextMenu(compDirRow, { clientX: 80, clientY: 90 });
    const dirMenu = screen.getByTestId('file-tree-context-menu');
    expect(within(dirMenu).queryByRole('menuitem', { name: 'Open' })).not.toBeInTheDocument();
    expect(within(dirMenu).getByRole('menuitem', { name: 'Copy path' })).toBeInTheDocument();
    expect(within(dirMenu).getByRole('menuitem', { name: 'Copy name' })).toBeInTheDocument();

    fireEvent.click(within(dirMenu).getByRole('menuitem', { name: 'Show in Explorer' }));
    await waitFor(() => {
      expect(revealSpy).toHaveBeenCalledWith('src/components');
    });

    fireEvent.contextMenu(compDirRow, { clientX: 80, clientY: 90 });
    fireEvent.click(within(screen.getByTestId('file-tree-context-menu')).getByRole('menuitem', { name: 'Copy name' }));
    expect(writeText).toHaveBeenLastCalledWith('components');
  });

  it('clamps context menu inside viewport and closes on outside click, Escape, and scroll', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: 260, configurable: true, writable: true });

    render(
      <FileTree
        lang="th"
        files={['src/App.tsx']}
        onSelectFile={vi.fn()}
      />
    );

    const fileRow = document.querySelector('[data-file-path="src/App.tsx"]') as HTMLElement;

    // Viewport clamping near bottom-right corner
    fireEvent.contextMenu(fileRow, { clientX: 355, clientY: 255 });
    const menu = screen.getByTestId('file-tree-context-menu');
    const leftPx = Number.parseFloat(menu.style.left);
    const topPx = Number.parseFloat(menu.style.top);
    expect(leftPx).toBeGreaterThanOrEqual(8);
    expect(leftPx + 180).toBeLessThanOrEqual(360);
    expect(topPx).toBeGreaterThanOrEqual(8);
    expect(topPx + 120).toBeLessThanOrEqual(260);

    // Escape closes
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // Outside click closes
    fireEvent.contextMenu(fileRow, { clientX: 40, clientY: 40 });
    expect(screen.getByTestId('file-tree-context-menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();

    // Scroll closes
    fireEvent.contextMenu(fileRow, { clientX: 40, clientY: 40 });
    expect(screen.getByTestId('file-tree-context-menu')).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('file-tree-list'));
    expect(screen.queryByTestId('file-tree-context-menu')).not.toBeInTheDocument();
  });

  it('renders distinct viewer states (loading, binary, empty, truncated, error) without offering message text to CodeBlock', () => {
    const baseProps = {
      status: null,
      job: null,
      approvals: null,
      repoFiles: ['a.ts', 'img.png', 'empty.txt', 'big.log', 'missing.ts'],
      onSelectFile: vi.fn().mockResolvedValue(undefined),
      onRefreshFiles: vi.fn().mockResolvedValue(undefined),
      onApplyJob: vi.fn().mockResolvedValue(undefined),
      onVerifyProject: vi.fn().mockResolvedValue(undefined),
      onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
      onDecideApproval: vi.fn().mockResolvedValue(undefined),
      onClose: vi.fn(),
    };

    // 1. Loading
    const { rerender } = render(
      <ReviewPanel
        {...baseProps}
        lang="en"
        selectedFilePath="a.ts"
        selectedFileContent=""
        selectedFile={{ path: 'a.ts', content: '', loading: true }}
      />
    );
    expect(screen.getByTestId('file-viewer-loading')).toHaveTextContent('Loading file…');
    expect(screen.queryByTitle('Copy code')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Download file')).not.toBeInTheDocument();

    // Tree & viewer share panel height with independent scroll containers
    expect(screen.getByTestId('file-tree-pane').className).toContain('flex-1');
    expect(screen.getByTestId('file-viewer-pane').className).toContain('flex-1');
    expect(screen.getByTestId('file-viewer-scroll').className).toContain('overflow-y-auto');

    // 2. Binary
    rerender(
      <ReviewPanel
        {...baseProps}
        lang="en"
        selectedFilePath="img.png"
        selectedFileContent=""
        selectedFile={{ path: 'img.png', content: '', binary: true }}
      />
    );
    expect(screen.getByTestId('file-viewer-binary')).toHaveTextContent('Binary file cannot be displayed as text.');
    expect(screen.queryByTitle('Copy code')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Download file')).not.toBeInTheDocument();

    // 3. Empty
    rerender(
      <ReviewPanel
        {...baseProps}
        lang="en"
        selectedFilePath="empty.txt"
        selectedFileContent=""
        selectedFile={{ path: 'empty.txt', content: '' }}
      />
    );
    expect(screen.getByTestId('file-viewer-empty')).toHaveTextContent('This file is empty.');
    expect(screen.queryByTitle('Copy code')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Download file')).not.toBeInTheDocument();

    // 4. Truncated: shows warning banner AND renders actual file content in CodeBlock without banner text
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    rerender(
      <ReviewPanel
        {...baseProps}
        lang="en"
        selectedFilePath="big.log"
        selectedFileContent="line 1\nline 2"
        selectedFile={{ path: 'big.log', content: 'line 1\nline 2', truncated: true }}
      />
    );
    expect(screen.getByTestId('file-viewer-truncated')).toBeInTheDocument();
    expect(screen.getByTestId('file-viewer-pane')).toHaveTextContent('line 1');
    fireEvent.click(screen.getByTitle('Copy code'));
    expect(writeText).toHaveBeenCalledWith('line 1\nline 2');

    // 5. Load error (Thai)
    rerender(
      <ReviewPanel
        {...baseProps}
        lang="th"
        selectedFilePath="missing.ts"
        selectedFileContent=""
        selectedFile={{ path: 'missing.ts', content: '', error: 'file not found' }}
      />
    );
    expect(screen.getByTestId('file-viewer-error')).toHaveTextContent('โหลดไฟล์ไม่สำเร็จ');
    expect(screen.getByTestId('file-viewer-error')).toHaveTextContent('file not found');
    expect(screen.queryByTitle('Copy code')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Download file')).not.toBeInTheDocument();
  });

  it('clears old content on new selection/error and ignores stale /api/file responses in App', async () => {
    const fileADeferred = makeDeferred<Response>();
    const fileBDeferred = makeDeferred<Response>();
    let failNext = false;

    setupAppFileMock((rawUrl) => {
      if (rawUrl.endsWith('/api/files')) {
        return new Response(
          JSON.stringify({
            workspace: 'D:/repo',
            source: 'workspace',
            files: [
              { path: 'src/first.ts', size: 20 },
              { path: 'src/second.ts', size: 20 },
              { path: 'src/broken.ts', size: 20 },
            ],
          }),
          { status: 200 }
        );
      }
      if (rawUrl.includes('/api/file?path=src%2Ffirst.ts')) {
        return fileADeferred.promise;
      }
      if (rawUrl.includes('/api/file?path=src%2Fsecond.ts')) {
        return fileBDeferred.promise;
      }
      if (rawUrl.includes('/api/file?path=src%2Fbroken.ts')) {
        if (failNext) {
          return new Response(JSON.stringify({ error: 'not_found', message: 'file not found' }), { status: 404 });
        }
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<App />);

    // Open inspector -> switch to Files tab
    const toggleBtn = await screen.findByTestId('inspector-toggle-btn');
    fireEvent.click(toggleBtn);
    await screen.findByTestId('review-panel');
    fireEvent.click(screen.getByTestId('inspector-files-tab'));

    await waitFor(() => {
      expect(document.querySelector('[data-file-path="src/first.ts"]')).toBeInTheDocument();
    });

    // Click first.ts (slow), then click second.ts (faster)
    fireEvent.click(document.querySelector('[data-file-path="src/first.ts"]') as HTMLElement);
    expect(screen.getByTestId('file-viewer-loading')).toBeInTheDocument();

    fireEvent.click(document.querySelector('[data-file-path="src/second.ts"]') as HTMLElement);
    expect(screen.getByTestId('file-viewer-loading')).toBeInTheDocument();

    // second.ts finishes first
    fileBDeferred.resolve(
      new Response(
        JSON.stringify({
          path: 'src/second.ts',
          content: 'export const second = true;',
          source: 'workspace',
          truncated: false,
          binary: false,
        }),
        { status: 200 }
      )
    );
    await waitFor(() => {
      expect(screen.getByTestId('file-viewer-pane')).toHaveTextContent('export const second = true;');
    });

    // Slow first.ts resolves AFTER second.ts -> stale response MUST be ignored
    fileADeferred.resolve(
      new Response(
        JSON.stringify({
          path: 'src/first.ts',
          content: 'export const staleFirst = true;',
          source: 'workspace',
          truncated: false,
          binary: false,
        }),
        { status: 200 }
      )
    );
    await waitFor(() => {
      expect(screen.getByTestId('file-viewer-pane')).toHaveTextContent('export const second = true;');
    });
    expect(screen.getByTestId('file-viewer-pane')).not.toHaveTextContent('staleFirst');

    // Now click broken.ts -> old content ("second = true") clears immediately and error renders
    failNext = true;
    fireEvent.click(document.querySelector('[data-file-path="src/broken.ts"]') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByTestId('file-viewer-error')).toHaveTextContent('file not found');
    });
    expect(screen.getByTestId('file-viewer-pane')).not.toHaveTextContent('second = true');
  });

  it('handles binary and truncated /api/file payloads end-to-end in App without showing empty-file fallback', async () => {
    setupAppFileMock((rawUrl) => {
      if (rawUrl.endsWith('/api/files')) {
        return new Response(
          JSON.stringify({
            workspace: 'D:/repo',
            source: 'workspace',
            files: [
              { path: 'assets/logo.png', size: 1024 },
              { path: 'logs/large.txt', size: 512000 },
            ],
          }),
          { status: 200 }
        );
      }
      if (rawUrl.includes('/api/file?path=assets%2Flogo.png')) {
        return new Response(
          JSON.stringify({
            path: 'assets/logo.png',
            content: '',
            source: 'workspace',
            truncated: false,
            binary: true,
          }),
          { status: 200 }
        );
      }
      if (rawUrl.includes('/api/file?path=logs%2Flarge.txt')) {
        return new Response(
          JSON.stringify({
            path: 'logs/large.txt',
            content: 'head of large log',
            source: 'workspace',
            truncated: true,
            binary: false,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<App />);
    fireEvent.click(await screen.findByTestId('inspector-toggle-btn'));
    await screen.findByTestId('review-panel');
    fireEvent.click(screen.getByTestId('inspector-files-tab'));

    await waitFor(() => {
      expect(document.querySelector('[data-file-path="assets/logo.png"]')).toBeInTheDocument();
    });

    fireEvent.click(document.querySelector('[data-file-path="assets/logo.png"]') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByTestId('file-viewer-binary')).toBeInTheDocument();
    });
    expect(screen.queryByText('(empty file)')).not.toBeInTheDocument();

    fireEvent.click(document.querySelector('[data-file-path="logs/large.txt"]') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByTestId('file-viewer-truncated')).toBeInTheDocument();
      expect(screen.getByTestId('file-viewer-pane')).toHaveTextContent('head of large log');
    });
  });
});
