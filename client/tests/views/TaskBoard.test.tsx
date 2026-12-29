import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskBoard } from '../../src/views/TaskBoard';
import { TaskEntity, DecryptedTaskPayload } from '@oscar/shared';

describe('TaskBoard View', () => {
  const mockTasks: TaskEntity[] = [
    {
      id: 'task_001_mock_id_1234567',
      memoId: 'memo_001_mock_id_1234567',
      userId: 'usr_001_mock_id_1234567',
      encryptedPayload: {
        ciphertext: 'AAAA',
        iv: 'AAAAAAAAAAAAAAAA',
        authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
        keyId: 'v1',
      },
      category: 'WORK',
      priority: 'HIGH',
      status: 'DRAFT',
      scheduledDate: null,
      tags: ['sprint'],
      provenance: 'GEMINI_FLASH',
      modelVersion: 'gemini-2.5',
      createdAt: '2026-11-08T00:00:00.000Z',
      updatedAt: '2026-11-08T00:00:00.000Z',
    },
    {
      id: 'task_002_mock_id_1234567',
      memoId: 'memo_002_mock_id_1234567',
      userId: 'usr_001_mock_id_1234567',
      encryptedPayload: {
        ciphertext: 'AAAA',
        iv: 'AAAAAAAAAAAAAAAA',
        authTag: 'AAAAAAAAAAAAAAAAAAAAAA==',
        keyId: 'v1',
      },
      category: 'FINANCE',
      priority: 'MEDIUM',
      status: 'PENDING',
      scheduledDate: null,
      tags: ['tax'],
      provenance: 'GEMINI_FLASH',
      modelVersion: 'gemini-2.5',
      createdAt: '2026-11-08T00:00:00.000Z',
      updatedAt: '2026-11-08T00:00:00.000Z',
    },
  ];

  const mockDecrypted: Record<string, DecryptedTaskPayload> = {
    task_001_mock_id_1234567: {
      title: 'Sprint Planning Refinement',
      summary: 'Review user stories and backlog',
      subtasks: [{ title: 'Estimate story points', completed: false }],
    },
    task_002_mock_id_1234567: {
      title: 'Q4 Tax Filing Submission',
      summary: 'Transmit documents to CPA',
      subtasks: [{ title: 'Sign forms', completed: true }],
    },
  };

  it('distributes tasks into Active Backlog, In Progress, and Done columns and hides obsolete Review (Drafts) column', () => {
    render(
      <TaskBoard
        tasks={mockTasks}
        decryptedPayloads={mockDecrypted}
        isDecrypted={true}
        headerAction={<button type="button">List View</button>}
      />,
    );

    expect(screen.queryByTestId('taskboard-column-draft')).not.toBeInTheDocument();
    expect(screen.queryByText(/review \(drafts\)/i)).not.toBeInTheDocument();

    const backlogCol = screen.getByTestId('taskboard-column-pending');
    const inProgressCol = screen.getByTestId('taskboard-column-in_progress');
    const completedCol = screen.getByTestId('taskboard-column-completed');

    expect(backlogCol).toHaveTextContent('Q4 Tax Filing Submission');
    expect(inProgressCol).toHaveTextContent('No tasks');
    expect(completedCol).toHaveTextContent('No tasks');

    const resultsHeader = screen.getByTestId('tasks-results-header');
    expect(resultsHeader).toHaveTextContent('Tasks (2 tasks found)');
    expect(resultsHeader).toHaveTextContent('List View');
  });

  it('relays callbacks for status change, priority change, and subtask toggle', () => {
    const handleStatusChange = vi.fn();
    const handlePriorityChange = vi.fn();
    const handleSubtaskToggle = vi.fn();

    render(
      <TaskBoard
        tasks={mockTasks}
        decryptedPayloads={mockDecrypted}
        isDecrypted={true}
        onStatusChange={handleStatusChange}
        onPriorityChange={handlePriorityChange}
        onSubtaskToggle={handleSubtaskToggle}
      />,
    );

    const markDoneBtn = screen.getByRole('button', { name: /mark done/i });
    fireEvent.click(markDoneBtn);
    expect(handleStatusChange).toHaveBeenCalledWith('task_002_mock_id_1234567', 'COMPLETED');

    const urgentRadio = screen.getByRole('radio', { name: /urgent/i });
    fireEvent.click(urgentRadio);
    expect(handlePriorityChange).toHaveBeenCalledWith('task_002_mock_id_1234567', 'URGENT');

    const checkbox = screen.getByLabelText('Sign forms');
    fireEvent.click(checkbox);
    expect(handleSubtaskToggle).toHaveBeenCalledWith('task_002_mock_id_1234567', 0, false);
  });

  it('forwards custom category resolution props to TaskCard', () => {
    const workPendingTask: TaskEntity = { ...mockTasks[0], status: 'PENDING' };
    render(
      <TaskBoard
        tasks={[workPendingTask, mockTasks[1]]}
        decryptedPayloads={mockDecrypted}
        isDecrypted={true}
        resolveTaskCategoryId={(t) => (t.category === 'WORK' ? 'CUSTOM_WORK' : t.category)}
        resolveCategoryLabel={(id) => (id === 'CUSTOM_WORK' ? 'Custom Work' : id)}
      />,
    );

    expect(screen.getByText('Custom Work')).toBeInTheDocument();
  });
});
