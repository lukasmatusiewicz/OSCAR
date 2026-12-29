import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskCard } from '../../../src/components/organisms/TaskCard';
import { TaskEntity, DecryptedTaskPayload, TaskStatus } from '@oscar/shared';
import * as calendarExport from '../../../src/utils/calendarExport';

describe('TaskCard', () => {
  const mockTask: TaskEntity = {
    id: 'task_001_mock_id_1234567',
    memoId: 'memo_001_mock_id_1234567',
    userId: 'usr_001_mock_id_1234567',
    encryptedPayload: {
      ciphertext: 'base64ct',
      iv: 'base64iv',
      authTag: 'base64tag',
      keyId: 'v1',
    },
    category: 'WORK',
    priority: 'HIGH',
    status: 'DRAFT',
    scheduledDate: '2026-11-15T10:00:00.000Z',
    tags: ['audit', 'compliance'],
    provenance: 'GEMINI_FLASH',
    modelVersion: 'gemini-2.5-flash-001',
    createdAt: '2026-11-08T00:00:00.000Z',
    updatedAt: '2026-11-08T00:00:00.000Z',
  };

  const mockDecrypted: DecryptedTaskPayload = {
    title: 'Prepare Audit Report',
    summary: 'Reconcile compliance records and secure logs',
    subtasks: [
      { title: 'Check access tokens', completed: false },
      { title: 'Confirm encryption at rest', completed: true },
    ],
  };

  it('renders decrypted task details and category without obsolete Action Checklist', () => {
    render(<TaskCard task={mockTask} decryptedPayload={mockDecrypted} isDecrypted={true} />);

    expect(screen.getByText('Prepare Audit Report')).toBeInTheDocument();
    const summaryEl = screen.getByText('Reconcile compliance records and secure logs');
    expect(summaryEl).toBeInTheDocument();
    expect(summaryEl).toHaveStyle({
      whiteSpace: 'pre-line',
      wordBreak: 'break-word',
    });
    expect(screen.queryByText(/action checklist/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Check access tokens')).not.toBeInTheDocument();
    expect(screen.getByText('#audit')).toBeInTheDocument();
    expect(screen.getByText(/gemini 2.5/i)).toBeInTheDocument();
  });

  it('renders human oversight alert and confirm/dismiss actions when status is DRAFT', () => {
    const handleStatusChange = vi.fn();
    render(
      <TaskCard
        task={mockTask}
        decryptedPayload={mockDecrypted}
        onStatusChange={handleStatusChange}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/human oversight required/i);

    const confirmBtn = screen.getByRole('button', { name: /confirm task/i });
    fireEvent.click(confirmBtn);
    expect(handleStatusChange).toHaveBeenCalledWith(mockTask.id, 'PENDING');

    const dismissBtn = screen.getByRole('button', { name: /dismiss task/i });
    fireEvent.click(dismissBtn);
    expect(handleStatusChange).toHaveBeenCalledWith(mockTask.id, 'CANCELLED');
  });

  it('renders Smart Metadata Chips in DRAFT mode', () => {
    const taskWithMetadata: TaskEntity = {
      ...mockTask,
      scheduledDate: '2026-11-20T14:00:00Z',
    };
    const decryptedWithMetadata: DecryptedTaskPayload = {
      ...mockDecrypted,
      location: 'Kassel, Room 4B',
      contactPerson: 'Dr. Schmidt',
      amount: '1,500 EUR',
      scheduledTime: '2026-11-20 at 14:00',
    };

    render(
      <TaskCard
        task={taskWithMetadata}
        decryptedPayload={decryptedWithMetadata}
      />
    );

    expect(screen.getByTestId('smart-metadata-chips')).toBeInTheDocument();
    expect(screen.getByTestId('metadata-chip-scheduled')).toHaveTextContent(/2026-11-20/);
    expect(screen.getByTestId('metadata-chip-location')).toHaveTextContent('Kassel, Room 4B');
    expect(screen.getByTestId('metadata-chip-contact')).toHaveTextContent('Dr. Schmidt');
    expect(screen.getByTestId('metadata-chip-amount')).toHaveTextContent('1,500 EUR');
  });

  it('toggles interactive draft edit mode, edits fields, and confirms & saves task', () => {
    const handleStatusChange = vi.fn();
    const handleTaskUpdate = vi.fn();

    render(
      <TaskCard
        task={mockTask}
        decryptedPayload={mockDecrypted}
        onStatusChange={handleStatusChange}
        onTaskUpdate={handleTaskUpdate}
      />
    );

    // Edit button should be present in DRAFT mode
    const editBtn = screen.getByRole('button', { name: /edit draft/i });
    fireEvent.click(editBtn);

    // Draft edit mode is active
    expect(screen.getByTestId('draft-edit-mode')).toBeInTheDocument();

    // Edit Title & Summary
    const titleInput = screen.getByRole('textbox', { name: /^title$/i });
    fireEvent.change(titleInput, { target: { value: 'Updated Audit Report Title' } });

    const summaryInput = screen.getByRole('textbox', { name: /^description$/i });
    fireEvent.change(summaryInput, { target: { value: 'Updated Summary with details' } });

    // Edit Location, Contact Person, Amount, Scheduled Time
    const locationInput = screen.getByLabelText(/location/i);
    fireEvent.change(locationInput, { target: { value: 'Berlin Office' } });

    const contactInput = screen.getByLabelText(/contact person/i);
    fireEvent.change(contactInput, { target: { value: 'Anna Nowak' } });

    const amountInput = screen.getByLabelText(/amount/i);
    fireEvent.change(amountInput, { target: { value: '2500 PLN' } });

    const timeInput = screen.getByLabelText(/scheduled time/i);
    fireEvent.change(timeInput, { target: { value: 'Tomorrow at 10:00' } });

    // Subtasks editor: add an item
    const addItemBtn = screen.getByRole('button', { name: /\+ add item/i });
    fireEvent.click(addItemBtn);

    // Toggle subtask 2 completed checkbox in edit mode
    const subtask2Checkbox = screen.getByLabelText(/subtask 2 completed/i);
    fireEvent.click(subtask2Checkbox);

    // Edit new item title
    const subtaskInputs = screen.getAllByPlaceholderText(/subtask #/i);
    expect(subtaskInputs.length).toBe(3);
    fireEvent.change(subtaskInputs[2], { target: { value: 'New item to verify' } });

    // Remove first item
    const removeBtn = screen.getByRole('button', { name: /remove subtask 1/i });
    fireEvent.click(removeBtn);

    // Click Confirm & Save Task
    const saveBtn = screen.getByRole('button', { name: /confirm & save task/i });
    fireEvent.click(saveBtn);

    expect(handleTaskUpdate).toHaveBeenCalledWith(
      mockTask.id,
      expect.objectContaining({
        title: 'Updated Audit Report Title',
        summary: 'Updated Summary with details',
        location: 'Berlin Office',
        contactPerson: 'Anna Nowak',
        amount: '2500 PLN',
        scheduledTime: 'Tomorrow at 10:00',
        subtasks: expect.arrayContaining([
          expect.objectContaining({ title: 'Confirm encryption at rest' }),
          expect.objectContaining({ title: 'New item to verify' }),
        ]),
      })
    );
    expect(handleStatusChange).toHaveBeenCalledWith(mockTask.id, 'PENDING');
  });

  it('cancels draft edit mode when Cancel button is clicked', () => {
    const handleTaskUpdate = vi.fn();
    render(
      <TaskCard
        task={mockTask}
        decryptedPayload={mockDecrypted}
        onTaskUpdate={handleTaskUpdate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
    expect(screen.getByTestId('draft-edit-mode')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByTestId('draft-edit-mode')).not.toBeInTheDocument();
    expect(handleTaskUpdate).not.toHaveBeenCalled();
  });

  it('falls back to default action item when saving draft with empty subtasks', () => {
    const handleTaskUpdate = vi.fn();
    render(
      <TaskCard
        task={mockTask}
        decryptedPayload={{
          ...mockDecrypted,
          subtasks: [],
        }}
        onTaskUpdate={handleTaskUpdate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm & save task/i }));

    expect(handleTaskUpdate).toHaveBeenCalledWith(
      mockTask.id,
      expect.objectContaining({
        subtasks: [{ title: 'Action Item', completed: false }],
      })
    );
  });

  it('renders offline fallback provenance badge when provenance is DETERMINISTIC_FALLBACK', () => {
    const fallbackTask: TaskEntity = {
      ...mockTask,
      provenance: 'DETERMINISTIC_FALLBACK',
      modelVersion: 'rule-based-v1',
    };

    render(<TaskCard task={fallbackTask} decryptedPayload={mockDecrypted} />);
    expect(screen.getByText(/⚡ offline fallback/i)).toBeInTheDocument();
  });

  it('omits Action Checklist even when onSubtaskToggle prop is provided', () => {
    const handleToggle = vi.fn();
    render(
      <TaskCard
        task={mockTask}
        decryptedPayload={mockDecrypted}
        onSubtaskToggle={handleToggle}
      />
    );

    expect(screen.queryByText(/action checklist/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Check access tokens')).not.toBeInTheDocument();
    expect(handleToggle).not.toHaveBeenCalled();
  });

  it('handles mark done and reopen status buttons for active and completed tasks', () => {
    const handleStatusChange = vi.fn();
    const handlePriorityChange = vi.fn();

    const activeTask: TaskEntity = {
      ...mockTask,
      status: 'PENDING',
    };

    const { unmount } = render(
      <TaskCard
        task={activeTask}
        decryptedPayload={mockDecrypted}
        onStatusChange={handleStatusChange}
        onPriorityChange={handlePriorityChange}
      />
    );

    const markDoneBtn = screen.getByRole('button', { name: /✓ mark done/i });
    fireEvent.click(markDoneBtn);
    expect(handleStatusChange).toHaveBeenCalledWith(activeTask.id, 'COMPLETED');

    const priorityBtn = screen.getByRole('radio', { name: /low/i });
    fireEvent.click(priorityBtn);
    expect(handlePriorityChange).toHaveBeenCalledWith(activeTask.id, 'LOW');

    unmount();

    const completedTask: TaskEntity = {
      ...mockTask,
      status: 'COMPLETED',
    };

    render(
      <TaskCard
        task={completedTask}
        decryptedPayload={mockDecrypted}
        onStatusChange={handleStatusChange}
      />
    );

    const reopenBtn = screen.getByRole('button', { name: /↺ reopen/i });
    fireEvent.click(reopenBtn);
    expect(handleStatusChange).toHaveBeenCalledWith(completedTask.id, 'PENDING');
  });

  it('hides cleartext when isDecrypted is false or decryptedPayload is missing', () => {
    render(<TaskCard task={mockTask} isDecrypted={false} />);
    expect(screen.getByText(/🔒 encrypted task content/i)).toBeInTheDocument();
    expect(screen.queryByText('Prepare Audit Report')).not.toBeInTheDocument();
  });

  it('falls back to pending style for unknown task status', () => {
    render(
      <TaskCard
        task={{ ...mockTask, status: 'CUSTOM' as unknown as TaskStatus }}
        decryptedPayload={mockDecrypted}
      />
    );
    expect(screen.getByText('Prepare Audit Report')).toBeInTheDocument();
  });

  describe('RFC 5545 iCalendar Export Button', () => {
    let clickSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-calendar-url');
      window.URL.revokeObjectURL = vi.fn();
      clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    afterEach(() => {
      clickSpy.mockRestore();
    });

    it('renders "📅 Add to Calendar (.ics)" button on both DRAFT and confirmed tasks', () => {
      // 1. DRAFT state
      const { unmount } = render(
        <TaskCard task={mockTask} decryptedPayload={mockDecrypted} />
      );
      const draftExportBtn = screen.getByRole('button', {
        name: /add to calendar \(\.ics\)/i,
      });
      expect(draftExportBtn).toBeInTheDocument();
      unmount();

      // 2. Confirmed PENDING state
      const confirmedTask: TaskEntity = { ...mockTask, status: 'PENDING' };
      const { unmount: unmountConfirmed } = render(
        <TaskCard task={confirmedTask} decryptedPayload={mockDecrypted} />
      );
      expect(
        screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })
      ).toBeInTheDocument();
      unmountConfirmed();

      // 3. COMPLETED state
      const completedTask: TaskEntity = { ...mockTask, status: 'COMPLETED' };
      render(<TaskCard task={completedTask} decryptedPayload={mockDecrypted} />);
      expect(
        screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })
      ).toBeInTheDocument();
    });

    it('invokes downloadICalendarFile when clicked', () => {
      const downloadSpy = vi.spyOn(calendarExport, 'downloadICalendarFile');
      render(<TaskCard task={mockTask} decryptedPayload={mockDecrypted} />);

      const exportBtn = screen.getByRole('button', {
        name: /add to calendar \(\.ics\)/i,
      });
      fireEvent.click(exportBtn);

      expect(downloadSpy).toHaveBeenCalledWith(mockTask, mockDecrypted);
      downloadSpy.mockRestore();
    });

    it('renders Fallback Engine provenance badge when provenance is unrecognized', () => {
      const customTask: TaskEntity = {
        ...mockTask,
        provenance: 'CUSTOM_ENGINE' as unknown as TaskEntity['provenance'],
      };

      render(<TaskCard task={customTask} decryptedPayload={mockDecrypted} />);
      expect(screen.getByText('🤖 Fallback Engine')).toBeInTheDocument();
    });

    it('invokes onPriorityChange callback when priority selector changes in non-draft card', () => {
      const handlePriorityChange = vi.fn();
      const pendingTask: TaskEntity = {
        ...mockTask,
        status: 'PENDING',
      };

      render(
        <TaskCard
          task={pendingTask}
          decryptedPayload={mockDecrypted}
          onPriorityChange={handlePriorityChange}
        />
      );

      const urgentBtn = screen.getByRole('radio', { name: /urgent/i });
      fireEvent.click(urgentBtn);
      expect(handlePriorityChange).toHaveBeenCalledWith(mockTask.id, 'URGENT');
    });

    it('handles unknown status fallback style smoothly', () => {
      const weirdTask: TaskEntity = {
        ...mockTask,
        status: 'ARCHIVED' as unknown as TaskEntity['status'],
      };

      render(<TaskCard task={weirdTask} decryptedPayload={mockDecrypted} />);
      expect(screen.getByTestId(`task-status-badge-${weirdTask.id}`)).toBeInTheDocument();
    });
  });

  describe('Task Deletion across all statuses', () => {
    it.each<TaskStatus>(['DRAFT', 'PENDING', 'IN_PROGRESS', 'COMPLETED'])(
      'renders Delete button and invokes onDelete for task in %s status',
      (status) => {
        const handleDelete = vi.fn();
        const testTask: TaskEntity = { ...mockTask, status };

        render(
          <TaskCard
            task={testTask}
            decryptedPayload={mockDecrypted}
            onDelete={handleDelete}
          />
        );

        const deleteBtn = screen.getByRole('button', { name: /delete task/i });
        expect(deleteBtn).toBeInTheDocument();
        fireEvent.click(deleteBtn);
        expect(handleDelete).toHaveBeenCalledWith(testTask.id);
      }
    );
  });

  describe('Confirmed Task Editing', () => {
    it('allows editing confirmed task (PENDING), displays "Edit Task" title, updates fields including scheduledDate, and preserves status', () => {
      const handleTaskUpdate = vi.fn();
      const handleStatusChange = vi.fn();
      const pendingTask: TaskEntity = { ...mockTask, status: 'PENDING' };

      render(
        <TaskCard
          task={pendingTask}
          decryptedPayload={mockDecrypted}
          onTaskUpdate={handleTaskUpdate}
          onStatusChange={handleStatusChange}
        />
      );

      // Click Edit button in actions area
      const editBtn = screen.getByRole('button', { name: /edit task/i });
      fireEvent.click(editBtn);

      // Verify title shows "Edit Task"
      expect(screen.getByText('✏️ Edit Task')).toBeInTheDocument();

      // Edit fields
      const titleInput = screen.getByRole('textbox', { name: /^title$/i });
      fireEvent.change(titleInput, { target: { value: 'Confirmed Task New Title' } });

      const dateInput = screen.getByLabelText(/scheduled date/i);
      fireEvent.change(dateInput, { target: { value: '2026-11-25' } });

      // Save
      const saveBtn = screen.getByRole('button', { name: /confirm & save task/i });
      fireEvent.click(saveBtn);

      expect(handleTaskUpdate).toHaveBeenCalledWith(
        pendingTask.id,
        expect.objectContaining({
          title: 'Confirmed Task New Title',
          scheduledDate: '2026-11-25',
        })
      );
      // Confirmed task status should NOT be transitioned to PENDING again
      expect(handleStatusChange).not.toHaveBeenCalled();
    });

    it('allows editing task in IN_PROGRESS status and shows Edit button', () => {
      const inProgressTask: TaskEntity = { ...mockTask, status: 'IN_PROGRESS' };

      render(
        <TaskCard
          task={inProgressTask}
          decryptedPayload={mockDecrypted}
        />
      );

      const editBtn = screen.getByRole('button', { name: /edit task/i });
      expect(editBtn).toBeInTheDocument();
    });

    it('applies responsive layout hardening styles and responsive edit grid', () => {
      render(
        <TaskCard
          task={mockTask}
          decryptedPayload={mockDecrypted}
        />
      );

      const card = screen.getByTestId(`task-card-${mockTask.id}`);
      expect(card).toHaveClass('oscar-task-card');
      expect(card).toHaveStyle({
        width: '100%',
        maxWidth: '100%',
      });
      expect(card.getAttribute('style')).toContain('min-width: 0');
      expect(card.getAttribute('style')).toContain('word-break: break-word');
      expect(card.getAttribute('style')).toContain('overflow-wrap: anywhere');

      // Enter edit mode
      const editBtn = screen.getByRole('button', { name: /edit draft/i });
      fireEvent.click(editBtn);

      const editMode = screen.getByTestId('draft-edit-mode');
      expect(editMode).toHaveStyle({
        width: '100%',
      });
      expect(editMode.getAttribute('style')).toContain('min-width: 0');

      // Find the metadata grid
      const gridContainer = screen.getByTestId('edit-mode-metadata-grid');
      expect(gridContainer).toHaveStyle({
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
      });
    });

    it('applies oscar-task-card and oscar-btn classes across task states and edit mode', () => {
      const { unmount } = render(
        <TaskCard
          task={mockTask}
          decryptedPayload={mockDecrypted}
          className="custom-card-class"
        />
      );

      const draftCard = screen.getByTestId(`task-card-${mockTask.id}`);
      expect(draftCard).toHaveClass('oscar-task-card', 'oscar-task-card--draft', 'custom-card-class');

      // Draft human oversight & footer action buttons include .oscar-btn
      expect(screen.getByRole('button', { name: /edit draft/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /confirm task/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /dismiss task/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /delete task/i })).toHaveClass('oscar-btn');

      // Enter draft edit mode and verify edit action buttons include .oscar-btn
      fireEvent.click(screen.getByRole('button', { name: /edit draft/i }));
      expect(screen.getByRole('button', { name: /remove subtask 1/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /\+ add item/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /cancel/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /confirm & save task/i })).toHaveClass('oscar-btn');
      unmount();

      // Confirmed PENDING state
      const pendingTask: TaskEntity = { ...mockTask, status: 'PENDING' };
      const { unmount: unmountPending } = render(
        <TaskCard task={pendingTask} decryptedPayload={mockDecrypted} />
      );
      const pendingCard = screen.getByTestId(`task-card-${pendingTask.id}`);
      expect(pendingCard).toHaveClass('oscar-task-card');
      expect(pendingCard).not.toHaveClass('oscar-task-card--draft');
      expect(screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /edit task/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /✓ mark done/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /delete task/i })).toHaveClass('oscar-btn');
      unmountPending();

      // COMPLETED state
      const completedTask: TaskEntity = { ...mockTask, status: 'COMPLETED' };
      render(<TaskCard task={completedTask} decryptedPayload={mockDecrypted} />);
      expect(screen.getByRole('button', { name: /↺ reopen/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })).toHaveClass('oscar-btn');
      expect(screen.getByRole('button', { name: /delete task/i })).toHaveClass('oscar-btn');
    });
  });

  describe('Manual Task Cleanup, Tag Filtering & Conditional ICS', () => {
    it('hides OFFLINE FALLBACK badge and Human Oversight banner for manual tasks', () => {
      const manualTask: TaskEntity = {
        ...mockTask,
        memoId: 'memo_manual_123456789',
        status: 'DRAFT',
        provenance: 'DETERMINISTIC_FALLBACK',
      };

      render(<TaskCard task={manualTask} decryptedPayload={mockDecrypted} />);

      expect(screen.queryByText(/offline fallback/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/human oversight required/i)).not.toBeInTheDocument();
    });

    it('filters out #fallback, #other, and internal cat:* hashtags', () => {
      const taggedTask: TaskEntity = {
        ...mockTask,
        tags: ['fallback', 'other', 'cat:READING', 'quarterly'],
      };

      render(<TaskCard task={taggedTask} decryptedPayload={mockDecrypted} />);

      expect(screen.queryByText('#fallback')).not.toBeInTheDocument();
      expect(screen.queryByText('#other')).not.toBeInTheDocument();
      expect(screen.queryByText('#cat:READING')).not.toBeInTheDocument();
      expect(screen.getByText('#quarterly')).toBeInTheDocument();
    });

    it('hides Add to Calendar (.ics) button when neither scheduledDate nor scheduledTime is set, and shows when scheduledTime is set', () => {
      const unscheduledTask: TaskEntity = {
        ...mockTask,
        scheduledDate: null,
        scheduledTime: null,
      };
      const unscheduledPayload: DecryptedTaskPayload = {
        ...mockDecrypted,
        scheduledDate: null,
        scheduledTime: null,
      };

      const { rerender } = render(
        <TaskCard task={unscheduledTask} decryptedPayload={unscheduledPayload} />,
      );
      expect(
        screen.queryByRole('button', { name: /add to calendar \(\.ics\)/i }),
      ).not.toBeInTheDocument();

      rerender(
        <TaskCard
          task={unscheduledTask}
          decryptedPayload={{ ...unscheduledPayload, scheduledTime: '14:30' }}
        />,
      );
      expect(screen.getByRole('button', { name: /add to calendar \(\.ics\)/i })).toBeInTheDocument();
    });

    it('supports selecting a custom category in Edit Mode and emits tags update', () => {
      const handleTaskUpdate = vi.fn();
      const pendingTask: TaskEntity = { ...mockTask, status: 'PENDING', tags: ['urgent'] };
      const customCategories = [
        { id: 'WORK', label: 'Work', baseCategory: 'WORK' as const, isDefault: true },
        { id: 'OTHER', label: 'Other', baseCategory: 'OTHER' as const, isDefault: true },
        { id: 'READING', label: 'Reading', baseCategory: 'OTHER' as const, isDefault: false },
      ];

      render(
        <TaskCard
          task={pendingTask}
          decryptedPayload={mockDecrypted}
          categories={customCategories}
          onTaskUpdate={handleTaskUpdate}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /edit task/i }));
      fireEvent.change(screen.getByLabelText(/^category$/i), { target: { value: 'READING' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm & save task/i }));

      expect(handleTaskUpdate).toHaveBeenCalledWith(
        pendingTask.id,
        expect.objectContaining({ title: mockDecrypted.title }),
        {
          category: 'OTHER',
          tags: ['urgent', 'cat:READING'],
        },
      );
      // Also exercise saving a task with no existing category change but tags unchanged
      fireEvent.click(screen.getByRole('button', { name: /edit task/i }));
      fireEvent.change(screen.getByLabelText(/^category$/i), { target: { value: 'WORK' } });
      fireEvent.click(screen.getByRole('button', { name: /confirm & save task/i }));
      expect(handleTaskUpdate).toHaveBeenCalledTimes(2);
    });

    it('hides obsolete Action Checklist on manual tasks and prevents priority pill wrapping', () => {
      const manualTask: TaskEntity = {
        ...mockTask,
        memoId: 'memo_manual_987654321',
        status: 'PENDING',
        provenance: 'DETERMINISTIC_FALLBACK',
      };
      const manualPayload: DecryptedTaskPayload = {
        title: 'Rotate Backup Key',
        summary: 'Confirm recovery passphrase is stored safely.',
        subtasks: [{ title: 'Review: Rotate Backup Key', completed: false }],
      };

      render(<TaskCard task={manualTask} decryptedPayload={manualPayload} />);

      expect(screen.queryByText(/action checklist/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Review:\s+Rotate Backup Key/)).not.toBeInTheDocument();

      const priorityWrap = screen.getByTestId(`priority-selector-wrap-${manualTask.id}`);
      expect(priorityWrap).toHaveStyle({
        whiteSpace: 'nowrap',
        wordBreak: 'normal',
        overflowWrap: 'normal',
      });
    });
  });
});
