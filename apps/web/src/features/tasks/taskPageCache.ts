import type { QueryClient } from '@tanstack/react-query';
import type { Task, TaskPage } from '../../types/tasks';

export async function updateTaskPages(client: QueryClient, id: string, patch: Partial<Task>) {
  await client.cancelQueries({ queryKey: ['tasks', 'page'] });
  const previous = client.getQueriesData<TaskPage>({ queryKey: ['tasks', 'page'] });
  client.setQueriesData<TaskPage>({ queryKey: ['tasks', 'page'] }, (page) => page && ({
    ...page, items: page.items.map((task) => task.id === id ? { ...task, ...patch } : task),
  }));
  return previous;
}

export function restoreTaskPages(client: QueryClient, previous: Awaited<ReturnType<typeof updateTaskPages>> | undefined) {
  previous?.forEach(([key, page]) => client.setQueryData(key, page));
}
