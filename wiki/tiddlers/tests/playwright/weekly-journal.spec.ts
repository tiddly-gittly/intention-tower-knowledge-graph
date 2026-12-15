import { expect, test } from '@playwright/test';
import type { Widget } from 'tiddlywiki';

interface TableWidget extends Widget {
  tableInstance?: {
    rowCount: number;
    getCellValue(column: number, row: number): string;
    getCellRelativeRect(column: number, row: number): { bounds: { x1: number; y1: number; y2: number } };
    updateSortState(sort: { field: string; order: string }): void;
  };
}

const plugin = '$:/plugins/linonetwo/intention-tower-knowledge-graph';

test.beforeEach(async ({ page }) => {
  await page.route(
    '**/recipes/default/tiddlers/**',
    route => route.request().method() === 'PUT' ? route.fulfill({ status: 204, headers: { etag: '"default/test/1:itkg"' } }) : route.continue(),
  );
  await page.goto('/');
  await page.waitForFunction('Boolean(window.$tw?.rootWidget)');
});

test('edits the selected week above the calendar and keeps each week’s text', async ({ page }) => {
  await page.evaluate(({ plugin }) => {
    const tw = $tw;
    tw.wiki.setText('$:/layout', 'text', undefined, '');
    tw.wiki.setText('$:/temp/ITKG/CurrentWeekIndex', 'text', undefined, '0');
    tw.wiki.setText('$:/config/NewJournal/Title', 'text', undefined, 'ITKG browser week YYYY-0MM-0DD');
    tw.wiki.addTiddler({ title: 'ITKG browser weekly journal', text: `{{${plugin}/ViewTemplate/ArrangeNextWeek}}` });
    tw.wiki.addTiddler({ title: '$:/StoryList', list: ['ITKG browser weekly journal'] });
  }, { plugin });

  const editor = page.locator('.itkg-week-journal-editor textarea');
  const create = page.getByRole('button', { name: /创建周记/ });
  await expect(create).toBeVisible();
  await create.click();
  await expect(editor).toBeVisible();
  await expect(page.locator('.itkg-week-journal-editor')).toHaveText('');
  await expect(editor).toHaveValue('');
  await editor.fill('本周回顾：完成意义之塔优化');
  await editor.blur();
  await expect.poll(() =>
    page.evaluate(() => {
      const tw = $tw;
      const title = document.querySelector('.itkg-week-journal-select-container button:nth-child(2)')!.textContent.trim();
      return tw.wiki.getTiddlerText(title);
    })
  ).toBe('本周回顾：完成意义之塔优化');

  const editorBox = await editor.boundingBox();
  const calendarBox = await page.locator('.itkg-week-arrangement-weeks-container').boundingBox();
  expect(editorBox!.y + editorBox!.height).toBeLessThanOrEqual(calendarBox!.y);

  await page.getByRole('button', { name: '下一周', exact: true }).click();
  await expect(create).toBeVisible();
  await create.click();
  await editor.fill('下周计划：完善任务管理');
  await editor.blur();
  await page.getByRole('button', { name: '上一周', exact: true }).click();
  await expect(editor).toHaveValue('本周回顾：完成意义之塔优化');
  await page.getByRole('button', { name: '下一周', exact: true }).click();
  await expect(editor).toHaveValue('下周计划：完善任务管理');
});

test('sorts priorities through the canvas header and formats dates locally', async ({ page }) => {
  await page.evaluate(({ plugin }) => {
    const tw = $tw;
    tw.wiki.setText('$:/layout', 'text', undefined, '');
    for (const [index, priority] of ['Medium', 'High', 'Low'].entries()) {
      tw.wiki.addTiddler({
        title: `ITKG browser row ${index}`,
        tmo_priority: priority,
        tmo_importance: ['10', '2', '7'][index],
        modified: new Date(['2024-12-31T02:09:27Z', '2023-01-01T02:09:27Z', '2024-02-01T02:09:27Z'][index]),
      });
    }
    tw.wiki.addTiddler({
      title: 'ITKG browser table',
      text:
        `<$basic-table filter="[prefix[ITKG browser row ]]" sort="tmo_priority" columns="""$tw.modules.execute('${plugin}/utils/table-columns.js').getColumns(['title', 'tmo_priority', 'modified', 'tmo_importance'])""" />`,
    });
    tw.wiki.addTiddler({ title: '$:/StoryList', list: ['ITKG browser table'] });
  }, { plugin });
  await expect(page.locator('.tc-hyper-table canvas').first()).toBeVisible();
  const table = await page.waitForFunction(() => {
    function find(widget: TableWidget): TableWidget | undefined {
      if (widget.tableInstance) return widget;
      for (const child of widget.children) {
        const result = find(child);
        if (result) return result;
      }
    }
    const instance = find($tw.rootWidget)?.tableInstance;
    return instance?.rowCount === 4 ? instance : undefined;
  });
  const values = (column: number) => table.evaluate((instance, column) => [1, 2, 3].map(row => instance!.getCellValue(column, row)), column);
  const priorities = () => values(1);
  await expect.poll(priorities).toEqual(['低', '中', '高']);
  const dateText = (await values(2))[0];
  const expectedDate = await page.evaluate(() => new Intl.DateTimeFormat('zh-Hans', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date('2024-02-01T02:09:27Z')));
  expect(dateText).toBe(expectedDate);
  const header = await table.evaluate(instance => {
    const rect = instance!.getCellRelativeRect(1, 0);
    return { x: rect.bounds.x1 + 72, y: (rect.bounds.y1 + rect.bounds.y2) / 2 };
  });
  await page.locator('.tc-hyper-table canvas').first().click({ position: header });
  await expect.poll(priorities).toEqual(['低', '中', '高']);
  await page.locator('.tc-hyper-table canvas').first().click({ position: header });
  await expect.poll(priorities).toEqual(['高', '中', '低']);

  for (
    const [field, column, ascending] of [
      ['tmo_importance', 3, ['2', '7', '10']],
      ['modified', 0, ['ITKG browser row 1', 'ITKG browser row 2', 'ITKG browser row 0']],
      ['title', 0, ['ITKG browser row 0', 'ITKG browser row 1', 'ITKG browser row 2']],
    ] as const
  ) {
    for (const order of ['asc', 'desc'] as const) {
      await table.evaluate((instance, sort) => {
        instance!.updateSortState(sort);
      }, { field, order });
      await expect.poll(() => values(column)).toEqual(order === 'asc' ? [...ascending] : [...ascending].reverse());
    }
  }
});
