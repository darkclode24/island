(() => {
  'use strict';

  let ctx;
  let tasks = [];
  let showDoneTasks = false;
  let addTaskMotion;

  let todoCount;
  let focusTask;
  let compactTasks;
  let compactTasksText;
  let todoPanel;
  let todoTabs;
  let todoForm;
  let todoScroll;
  let todoList;
  let todoEmpty;
  let todoInput;
  let addTaskButton;

  function updateTodoCount() {
    const open = tasks.filter((task) => !task.done).length;
    const activeTask = tasks.find((task) => !task.done && task.active);
    const count = showDoneTasks ? tasks.length - open : open;
    todoCount.textContent = count ? `${count} ${showDoneTasks ? 'done' : 'open'}` : '';
    todoCount.hidden = false;
    focusTask.hidden = !activeTask;
    focusTask.querySelector('span').textContent = activeTask?.text ?? '';
    todoEmpty.textContent = showDoneTasks ? 'No completed tasks' : 'No tasks in progress';
    todoEmpty.hidden = count > 0;
    ctx.state.pinnedTask = activeTask ? activeTask.text : '';
    ctx.state.openTaskCount = open;
    if (activeTask) {
      compactTasks.setAttribute('data-active', '');
      if (compactTasksText.textContent !== activeTask.text) {
        compactTasksText.textContent = activeTask.text;
      }
      compactTasks.dataset.label = `Active task: ${activeTask.text}`;
    } else {
      compactTasks.removeAttribute('data-active');
      compactTasksText.textContent = open ? String(open) : '';
      compactTasks.dataset.label = open ? `${open} ${open === 1 ? 'Task' : 'Tasks'}` : '';
    }
    ctx.compact.updateCompactDetails();
  }

  function syncActiveTaskRows() {
    const openTasks = tasks.filter((task) => !task.done);
    if (showDoneTasks) return;
    todoList.querySelectorAll('li:not([data-leaving])').forEach((row, index) => {
      const task = openTasks[index];
      const isActive = Boolean(task?.active);
      row.toggleAttribute('data-active', isActive);
      const pin = row.querySelector('.todo-pin');
      if (pin && task) {
        pin.setAttribute('aria-pressed', String(isActive));
        pin.setAttribute('aria-label', isActive ? `Unpin ${task.text} from Island` : `Show ${task.text} on Island`);
      }
    });
  }

  function toggleActiveTask(targetTask) {
    const next = !targetTask.active;
    for (const task of tasks) task.active = false;
    if (next && !targetTask.done) targetTask.active = true;
    syncActiveTaskRows();
    saveTasks();
    updateTodoOverflow();
  }

  function updateTodoOverflow() {
    ctx.shell.updateOverflow(todoScroll);
  }

  function setTodoStatus(done, focus = false) {
    showDoneTasks = done;
    ctx.byId('todo-tabs').style.setProperty('--seg', done ? '1' : '0');
    for (const [index, tab] of todoTabs.entries()) {
      const selected = Boolean(index) === done;
      tab.setAttribute('aria-selected', selected);
      tab.tabIndex = selected ? 0 : -1;
    }
    const activeTab = todoTabs[Number(done)];
    todoScroll.setAttribute('aria-labelledby', activeTab.id);
    todoForm.hidden = done;
    todoList.replaceChildren(...tasks.filter((task) => task.done === done).map(taskItem));
    todoScroll.scrollTop = 0;
    updateTodoCount();
    updateTodoOverflow();
    if (focus) activeTab.focus({ preventScroll: true });
  }

  function saveTasks() {
    ctx.store.saveTodos(tasks);
    updateTodoCount();
  }

  function removeVisibleTask(item, focusSelector, moveFocus = false) {
    let nextItem = item.nextElementSibling;
    while (nextItem?.inert) nextItem = nextItem.nextElementSibling;
    if (!nextItem) {
      nextItem = item.previousElementSibling;
      while (nextItem?.inert) nextItem = nextItem.previousElementSibling;
    }
    if (item.querySelector('input:checked') && !ctx.reducedMotion.matches && !showDoneTasks) {
      item.inert = true;
      item.setAttribute('data-leaving', '');
      const height = item.offsetHeight;
      const exit = item.animate([
        { height: `${height}px`, opacity: 1 },
        { height: `${height}px`, opacity: 0.7, offset: 0.48 },
        { height: '0px', opacity: 0 },
      ], { duration: 280, easing: 'ease-in-out' });
      exit.onfinish = () => {
        item.remove();
        if (!todoList.children.length) todoEmpty.hidden = false;
        updateTodoOverflow();
      };
    } else item.remove();
    saveTasks();
    if (item.isConnected) todoEmpty.hidden = true;
    updateTodoOverflow();
    if (moveFocus) {
      const fallback = todoTabs[Number(showDoneTasks)];
      (nextItem?.querySelector(focusSelector) || fallback).focus();
    } else if (document.activeElement && item.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }

  function taskItem(task) {
    const item = document.createElement('li');
    item.className = 'item-row';
    if (!task.done && task.active) item.setAttribute('data-active', '');
    if (task.done) item.toggleAttribute('data-done', true);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', task.text);
    checkbox.checked = task.done;
    checkbox.addEventListener('change', () => {
      const keyboard = checkbox.matches(':focus-visible');
      task.done = checkbox.checked;
      if (task.done) task.active = false;
      item.toggleAttribute('data-done', task.done);
      removeVisibleTask(item, 'input', keyboard);
    });

    const main = document.createElement('div');
    main.className = 'item-main';
    const text = document.createElement('span');
    text.className = 'item-title';
    const title = document.createElement('span');
    title.textContent = task.text;
    text.append(title);
    ctx.shell.makeEditable(text, task.text, 'Edit task', (value) => {
      task.text = value;
      title.textContent = value;
      checkbox.setAttribute('aria-label', value);
      remove.setAttribute('aria-label', `Remove ${value}`);
      syncActiveTaskRows();
      saveTasks();
      updateTodoOverflow();
    });
    main.append(text);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    if (!task.done) {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'icon-button todo-pin';
      const isActive = Boolean(task.active);
      pin.setAttribute('aria-pressed', String(isActive));
      pin.setAttribute('aria-label', isActive ? `Unpin ${task.text} from Island` : `Show ${task.text} on Island`);
      const pinIcon = document.createElement('i');
      pinIcon.className = 'icon icon-pin';
      pinIcon.setAttribute('aria-hidden', 'true');
      pin.append(pinIcon);
      pin.addEventListener('click', (event) => {
        toggleActiveTask(task);
        if (event.detail > 0) pin.blur();
      });
      actions.append(pin);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button del';
    remove.setAttribute('aria-label', `Remove ${task.text}`);
    const icon = document.createElement('i');
    icon.className = 'icon icon-x';
    icon.setAttribute('aria-hidden', 'true');
    remove.append(icon);
    remove.addEventListener('click', (event) => {
      const index = tasks.indexOf(task);
      const deleted = { task, next: tasks[index + 1] };
      tasks.splice(index, 1);
      removeVisibleTask(item, 'button:last-child', event.detail === 0);
      const snippet = task.text.length > 18 ? `${task.text.slice(0, 18)}...` : task.text;
      ctx.shell.showUndoToast(todoPanel, `Deleted "${snippet}"`, () => {
        if (tasks.some((entry) => entry.active)) deleted.task.active = false;
        const restoreAt = tasks.indexOf(deleted.next);
        tasks.splice(restoreAt < 0 ? tasks.length : restoreAt, 0, deleted.task);
        saveTasks();
        setTodoStatus(deleted.task.done);
        todoList.children[tasks.filter((entry) => entry.done === deleted.task.done).indexOf(deleted.task)]?.scrollIntoView({ block: 'nearest' });
      }, 3500);
    });

    actions.append(remove);
    item.append(checkbox, main, actions);
    return item;
  }

  function init(sharedCtx) {
    ctx = sharedCtx;
    const { byId, dom, store } = ctx;

    tasks = store.loadTodos();

    todoCount = byId('todo-count');
    focusTask = byId('focus-task');
    compactTasks = dom.compactTasks;
    compactTasksText = byId('compact-tasks-text');
    todoPanel = byId('panel-todo');
    todoTabs = [byId('todo-open-tab'), byId('todo-done-tab')];
    todoForm = byId('todo-form');
    todoScroll = byId('todo-entries');
    todoList = byId('todo-list');
    todoEmpty = byId('todo-empty');
    todoInput = byId('todo-input');
    addTaskButton = todoForm.querySelector('button');

    todoTabs.forEach((tab, index) => {
      tab.addEventListener('click', () => {
        if (showDoneTasks !== Boolean(index)) setTodoStatus(Boolean(index));
      });
    });

    byId('todo-tabs').addEventListener('keydown', (event) => {
      const targetByKey = { ArrowLeft: !showDoneTasks, ArrowRight: !showDoneTasks, Home: false, End: true };
      if (!Object.hasOwn(targetByKey, event.key)) return;
      event.preventDefault();
      setTodoStatus(targetByKey[event.key], true);
    });

    todoInput.addEventListener('input', () => {
      addTaskButton.disabled = !todoInput.value.trim();
    });

    todoForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = todoInput.value.trim();
      if (!text) return;
      const task = { text, done: false, active: false };
      tasks.unshift(task);
      const row = taskItem(task);
      if (!ctx.reducedMotion.matches) {
        row.classList.add('task-arrival');
        row.addEventListener('animationend', () => row.classList.remove('task-arrival'), { once: true });
      }
      todoList.prepend(row);
      todoScroll.scrollTop = 0;
      saveTasks();
      updateTodoOverflow();
      todoInput.value = '';
      addTaskButton.disabled = true;
      todoInput.focus();
      if (!ctx.reducedMotion.matches) {
        addTaskMotion?.cancel();
        addTaskMotion = addTaskButton.animate([
          { scale: 0.9 },
          { scale: 1.035, offset: 0.65 },
          { scale: 1 },
        ], { duration: 180, easing: 'ease-out' });
      }
    });

    setTodoStatus(false);
    todoScroll.addEventListener('scroll', updateTodoOverflow);
    new ResizeObserver(updateTodoOverflow).observe(todoScroll);
  }

  window.Island = window.Island || {};
  window.Island.todo = {
    init,
  };
})();
