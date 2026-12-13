import { useState } from "react";

import { cn } from "@/utils/cn";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { TimeEstimateInput } from "@/components/form";

import { PRIORITY_BADGE } from "@/core/tasks/entity";
import {
  TASK_PRIORITY_OPTIONS as PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS as STATUS_OPTIONS,
} from "@/constants/task";
import { formatDateDayMonthYear } from "@/utils/date";

import { getInitials } from "@/utils/user";
import { TASK_TAG_OPTIONS } from "@/schemas/tasks";

import {
  X,
  CalendarDays,
  ChevronDown,
  User,
  Clock,
  Flag,
  AlertCircle,
  Plus,
  Tag,
  Check,
} from "lucide-react";

import type { MemberOption } from "./types";
import { RelativeTime, TAG_COLORS } from "./TaskDetailFields";

import { useTaskDraft } from "./useTaskDraft";

import type { TaskDetail } from "@/core/task-detail/entity";
export function TaskProperties({
  task,
  draft,
  allMembers,
  currentUserId,
  isSaving,
  onSave,
  onLogTime,
  canLogTime,
}: {
  task: TaskDetail;
  draft: ReturnType<typeof useTaskDraft>;
  allMembers: MemberOption[];
  currentUserId?: string;
  isSaving: boolean;
  onSave: () => void;
  onLogTime: () => void;
  canLogTime: boolean;
}) {
  const access = task.access;
  const {
    localStatus,
    setLocalStatus,
    localPriority,
    setLocalPriority,
    localAssignees,
    setLocalAssignees,
    localDueDate,
    setLocalDueDate,
    localEstimate,
    setLocalEstimate,
    localReporterName,
    localReporterId,
    isDirty,
    handleDiscard,
    localTags,
    setLocalTags,
  } = draft;
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [tagPopoverOpen, setTagPopoverOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");

  const filteredMembers = memberSearch
    ? allMembers.filter(
        (m) =>
          m.name.toLowerCase().includes(memberSearch.toLowerCase()) ||
          m.email.toLowerCase().includes(memberSearch.toLowerCase()),
      )
    : allMembers;

  function toggleTag(tag: string) {
    const updated = localTags.includes(tag)
      ? localTags.filter((t) => t !== tag)
      : [...localTags, tag];
    setLocalTags(updated);
  }

  const allTagOptions = Array.from(new Set([...TASK_TAG_OPTIONS, ...localTags]));
  const filteredTagOptions = tagSearch
    ? allTagOptions.filter((t) => t.toLowerCase().includes(tagSearch.toLowerCase()))
    : allTagOptions;

  const selectedPriority = PRIORITY_OPTIONS.find((p) => p.value === localPriority);

  return (
    <div className="rounded-card border-border mb-5 overflow-hidden border text-sm">
      {/* Status - full width */}
      <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
        <div className="text-muted-foreground flex w-24 shrink-0 items-center gap-1.5 text-xs font-medium">
          <AlertCircle size={11} /> Status
        </div>
        <Select disabled={!access.canEdit} value={localStatus} onValueChange={setLocalStatus}>
          <SelectTrigger className="h-8 w-44 cursor-pointer border bg-transparent px-2 text-xs shadow-none focus:ring-0">
            <SelectValue>
              {(() => {
                const opt = STATUS_OPTIONS.find((o) => o.value === localStatus);
                return opt ? (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: opt.color }}
                    />
                    {opt.label}
                  </span>
                ) : null;
              })()}
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" side="bottom" align="start">
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value} className="text-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: opt.color }}
                  />
                  {opt.label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 2-column grid */}
      <div className="grid grid-cols-2">
        {/* Priority */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <Flag size={10} /> Priority
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="text-foreground hover:text-foreground flex h-8 cursor-pointer items-center gap-1.5 rounded-md border p-3 text-xs transition-colors"
              >
                {selectedPriority ? (
                  <>
                    {/* <span
                                  className="h-2 w-2 rounded-full"
                                  style={{
                                    backgroundColor: selectedPriority.color,
                                  }}
                                /> */}
                    <span
                      className={`rounded-pill px-1.5 py-0.5 text-[10px] font-medium capitalize ${PRIORITY_BADGE[localPriority ?? ""] ?? ""}`}
                    >
                      {selectedPriority.label}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">No priority</span>
                )}
                <ChevronDown size={11} className="text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-36">
              <DropdownMenuItem
                disabled={!access.canEdit}
                onClick={() => setLocalPriority(null)}
                className="cursor-pointer gap-2 text-xs"
              >
                <span className="border-muted-foreground h-2 w-2 rounded-full border" /> None
              </DropdownMenuItem>
              {PRIORITY_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  disabled={!access.canEdit}
                  key={opt.value}
                  onClick={() => setLocalPriority(opt.value)}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: opt.color }} />
                  {opt.label}
                  {localPriority === opt.value && (
                    <span className="text-muted-foreground ml-auto text-[10px]">✓</span>
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Assignee - multi-select */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <User size={10} /> Assignee
          </span>
          <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
            <PopoverTrigger disabled={!access.canEdit} asChild>
              <button
                type="button"
                className="hover:text-foreground flex h-8.5 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs transition-colors"
              >
                {localAssignees.length > 0 ? (
                  <>
                    <div className="flex -space-x-1.5">
                      {localAssignees.slice(0, 3).map((a) => (
                        <div
                          key={a.userId}
                          className={cn(
                            "ring-background flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold ring-1",
                            a.userId === currentUserId
                              ? "bg-primary text-primary-foreground"
                              : "bg-brand-100 text-primary",
                          )}
                          title={a.name}
                        >
                          {getInitials(a.name)}
                        </div>
                      ))}
                      {localAssignees.length > 3 && (
                        <div className="bg-secondary text-foreground ring-background flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold ring-1">
                          +{localAssignees.length - 3}
                        </div>
                      )}
                    </div>
                    <span className="text-foreground truncate">
                      {localAssignees.length === 1
                        ? localAssignees[0].name
                        : `${localAssignees.length} assignees`}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Unassigned</span>
                )}
                <ChevronDown size={11} className="text-muted-foreground shrink-0" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="start">
              <Input
                placeholder="Search members…"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                className="mb-2 h-7 text-xs"
              />
              <div className="max-h-48 space-y-0.5 overflow-y-auto">
                {localAssignees.length > 0 && (
                  <button
                    disabled={!access.canEdit}
                    type="button"
                    onClick={() => {
                      setLocalAssignees([]);
                      setAssigneeOpen(false);
                    }}
                    className="text-muted-foreground hover:bg-secondary flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-xs"
                  >
                    <User size={14} /> Unassign all
                  </button>
                )}
                {filteredMembers.map((m) => {
                  const isSelected = localAssignees.some((a) => a.userId === m.userId);
                  return (
                    <button
                      disabled={!access.canEdit}
                      key={m.userId}
                      type="button"
                      onClick={() => {
                        setLocalAssignees((prev) =>
                          isSelected
                            ? prev.filter((a) => a.userId !== m.userId)
                            : [...prev, { userId: m.userId, name: m.name }],
                        );
                        setMemberSearch("");
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors",
                        isSelected
                          ? "bg-secondary text-foreground font-medium"
                          : "hover:bg-secondary/50 text-muted-foreground",
                      )}
                    >
                      <div className="bg-brand-100 text-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold">
                        {getInitials(m.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-foreground truncate">{m.name}</p>
                        <p className="text-muted-foreground truncate">{m.email}</p>
                      </div>
                      {isSelected && <Check size={11} className="text-primary shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {/* Due date */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <CalendarDays size={10} /> Due date
          </span>
          <div className="flex min-w-0 items-center gap-1">
            <Popover>
              <PopoverTrigger disabled={!access.canEdit} asChild>
                <button
                  type="button"
                  className={cn(
                    "hover:bg-secondary flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
                    localDueDate ? "text-foreground font-medium" : "text-muted-foreground",
                  )}
                >
                  <CalendarDays size={12} />
                  {localDueDate ? formatDateDayMonthYear(localDueDate) : "Set date"}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={localDueDate ? new Date(localDueDate) : undefined}
                  onSelect={(date) => setLocalDueDate(date ? date.toISOString() : null)}
                />
              </PopoverContent>
            </Popover>
            {localDueDate && (
              <button
                disabled={!access.canEdit}
                type="button"
                onClick={() => setLocalDueDate(null)}
                className="text-muted-foreground hover:text-foreground flex h-5 w-5 items-center justify-center rounded transition-colors"
              >
                <X size={11} />
              </button>
            )}
          </div>
        </div>

        {/* Estimate */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <Clock size={10} /> Estimate
          </span>
          <TimeEstimateInput
            disabled={!access.canEdit}
            value={localEstimate}
            onChange={setLocalEstimate}
            size="sm"
            displayPlaceholder="Set estimate"
          />
        </div>

        {/* Log Time */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <Clock size={10} /> Time Logged
          </span>
          <button
            disabled={!canLogTime}
            type="button"
            onClick={onLogTime}
            className="border-border bg-secondary/50 text-muted-foreground hover:bg-secondary hover:text-foreground flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors"
          >
            <Plus size={10} />
            Log time
          </button>
        </div>

        {/* Reporter - static display */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <User size={10} /> Reporter
          </span>
          {localReporterName ? (
            <div className="flex items-center gap-1.5">
              <div
                className={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold",
                  localReporterId === currentUserId
                    ? "bg-primary text-primary-foreground"
                    : "bg-brand-100 text-primary",
                )}
              >
                {getInitials(localReporterName)}
              </div>
              <span className="text-foreground text-xs">{localReporterName}</span>
            </div>
          ) : (
            <span className="text-muted-foreground text-xs">-</span>
          )}
        </div>

        {/* Created at */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <Clock size={10} /> Created
          </span>
          <RelativeTime iso={task.createdAt} className="text-muted-foreground text-xs" />
        </div>

        {/* Updated at */}
        <div className="border-border flex items-center justify-between gap-1 border-r border-b px-4 py-2.5">
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] font-medium">
            <Clock size={10} /> Updated
          </span>
          <RelativeTime iso={task.updatedAt} className="text-muted-foreground text-xs" />
        </div>
      </div>

      {/* Save / Discard bar */}
      {isDirty && (
        <div className="border-border bg-secondary/40 flex items-center justify-end gap-2 border-t px-4 py-2">
          <button
            type="button"
            onClick={handleDiscard}
            className="text-muted-foreground hover:text-foreground cursor-pointer text-xs transition-colors"
          >
            Discard
          </button>
          <Button
            size="sm"
            className="h-7 cursor-pointer px-3 text-xs"
            onClick={onSave}
            disabled={!access.canEdit || isSaving}
          >
            {isSaving ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      )}

      {/* Tags */}
      <div className="border-border border-t px-4 py-3">
        <div className="text-muted-foreground mb-2.5 flex items-center gap-1.5 text-[11px] font-medium">
          <Tag size={10} /> Tags
        </div>
        {/* Selected tags */}
        <div className="mb-2 flex flex-wrap gap-1.5">
          {localTags.map((tag) => (
            <span
              key={tag}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium capitalize",
                TAG_COLORS[tag] ?? "bg-secondary text-foreground border-transparent",
              )}
            >
              {tag}
              <button
                disabled={!access.canEdit}
                type="button"
                onClick={() => toggleTag(tag)}
                className="text-current opacity-60 hover:opacity-100"
              >
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
        {/* Combobox popover */}
        <Popover open={tagPopoverOpen} onOpenChange={setTagPopoverOpen}>
          <PopoverTrigger disabled={!access.canEdit} asChild>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1 text-xs transition-colors"
            >
              <Plus size={11} /> Add tag
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-52 bg-white p-2" align="start" side="bottom" sideOffset={4}>
            <Input
              placeholder="Search or create tag…"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              className="mb-2 h-7 text-xs"
            />
            <div className="max-h-40 space-y-0.5 overflow-y-auto">
              {filteredTagOptions.map((tag) => (
                <button
                  disabled={!access.canEdit}
                  key={tag}
                  type="button"
                  onClick={() => {
                    toggleTag(tag);
                    setTagSearch("");
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs capitalize transition-colors",
                    localTags.includes(tag)
                      ? "bg-secondary font-medium"
                      : "hover:bg-secondary/50 text-muted-foreground",
                  )}
                >
                  {tag}
                  {localTags.includes(tag) && <Check size={11} className="text-primary" />}
                </button>
              ))}
              {tagSearch && !allTagOptions.includes(tagSearch.toLowerCase()) && (
                <button
                  disabled={!access.canEdit}
                  type="button"
                  onClick={() => {
                    toggleTag(tagSearch.toLowerCase());
                    setTagSearch("");
                  }}
                  className="text-primary hover:bg-secondary/50 flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1.5 text-xs transition-colors"
                >
                  <Plus size={11} /> Create &ldquo;{tagSearch}
                  &rdquo;
                </button>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
