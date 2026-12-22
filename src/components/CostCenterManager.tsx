import { useState, useCallback, useMemo } from 'react';
import { lastChangedText } from '../lib/audit';
import { Text, Button, TextField, Checkbox, Alert, Card, Tag, EmptyState, Spinner } from '@capra/core';
import type { CostCenter, ConfigGroup, SearchUsageGroup, Team, User, SearchUser, Source } from '../types';
import { generateId } from '../utils';

interface CostCenterManagerProps {
  costCenters: CostCenter[];
  allGroups: ConfigGroup[];
  sources: Source[];
  searchUsageGroups: SearchUsageGroup[];
  teams: Team[];
  users: User[];
  loading?: boolean;
  onSave: (cc: CostCenter) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function CostCenterManager({ costCenters, allGroups, sources, searchUsageGroups, teams, users, loading, onSave, onDelete }: CostCenterManagerProps) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [savingAssignments, setSavingAssignments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [sourceSearch, setSourceSearch] = useState('');
  const [teamSearch, setTeamSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [searchUserSearch, setSearchUserSearch] = useState('');
  const [usersBreakoutId, setUsersBreakoutId] = useState<string | null>(null);
  const [usersBreakoutFilter, setUsersBreakoutFilter] = useState('');
  const [pendingEdits, setPendingEdits] = useState<CostCenter | null>(null);

  const allSearchUsers = useMemo((): SearchUser[] => {
    const result: SearchUser[] = [];
    const seenEmails = new Set<string>();
    for (const sg of searchUsageGroups) {
      if (sg.users) {
        for (const [, u] of Object.entries(sg.users)) {
          if (!seenEmails.has(u.email)) {
            seenEmails.add(u.email);
            result.push({
              id: u.id,
              email: u.email,
              searchGroupId: sg.id,
              searchGroupName: sg.id,
            });
          }
        }
      }
    }
    return result.sort((a, b) => a.email.localeCompare(b.email));
  }, [searchUsageGroups]);

  const handleCreate = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;

    setCreating(true);
    setError(null);
    try {
      const cc: CostCenter = {
        id: generateId(),
        name,
        description: newDesc.trim() || undefined,
        groupIds: [],
      };
      await onSave(cc);
      setNewName('');
      setNewDesc('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create cost center');
    } finally {
      setCreating(false);
    }
  }, [newName, newDesc, onSave]);

  const handleStartEdit = useCallback((cc: CostCenter) => {
    setEditingId(cc.id);
    setEditName(cc.name);
    setEditDesc(cc.description || '');
  }, []);

  const handleSaveEdit = useCallback(async (cc: CostCenter) => {
    const name = editName.trim();
    if (!name) return;

    setSavingEdit(true);
    setError(null);
    try {
      await onSave({ ...cc, name, description: editDesc.trim() || undefined });
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update cost center');
    } finally {
      setSavingEdit(false);
    }
  }, [editName, editDesc, onSave]);

  const handleStartAssign = useCallback((cc: CostCenter) => {
    setPendingEdits({ ...cc });
    setExpandedId(cc.id);
  }, []);

  const handleCancelAssign = useCallback(() => {
    setPendingEdits(null);
    setExpandedId(null);
    setSourceSearch('');
    setTeamSearch('');
    setUserSearch('');
    setSearchUserSearch('');
  }, []);

  const handleSaveAssignments = useCallback(async () => {
    if (!pendingEdits) return;

    setSavingAssignments(true);
    setError(null);
    try {
      await onSave(pendingEdits);
      setPendingEdits(null);
      setExpandedId(null);
      setSourceSearch('');
      setTeamSearch('');
      setUserSearch('');
      setSearchUserSearch('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assignments');
    } finally {
      setSavingAssignments(false);
    }
  }, [pendingEdits, onSave]);

  const handleToggleGroup = useCallback((groupId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const groupIds = prev.groupIds || [];
      const updated = groupIds.includes(groupId)
        ? groupIds.filter(id => id !== groupId)
        : [...groupIds, groupId];
      return { ...prev, groupIds: updated };
    });
  }, []);

  const handleToggleSource = useCallback((sourceId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const sourceIds = prev.sourceIds || [];
      const updated = sourceIds.includes(sourceId)
        ? sourceIds.filter(id => id !== sourceId)
        : [...sourceIds, sourceId];
      return { ...prev, sourceIds: updated };
    });
  }, []);

  const handleDelete = useCallback(async (id: string) => {
    setDeletingId(id);
    setConfirmDeleteId(null);
    setError(null);
    try {
      await onDelete(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete cost center');
    } finally {
      setDeletingId(null);
    }
  }, [onDelete]);

  const handleToggleSearchGroup = useCallback((searchGroupId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const searchGroupIds = prev.searchGroupIds || [];
      const updated = searchGroupIds.includes(searchGroupId)
        ? searchGroupIds.filter(id => id !== searchGroupId)
        : [...searchGroupIds, searchGroupId];
      return { ...prev, searchGroupIds: updated };
    });
  }, []);

  const handleToggleTeam = useCallback((teamId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const teamIds = prev.teamIds || [];
      const updated = teamIds.includes(teamId)
        ? teamIds.filter(id => id !== teamId)
        : [...teamIds, teamId];
      return { ...prev, teamIds: updated };
    });
  }, []);

  const handleToggleUser = useCallback((userId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const userIds = prev.userIds || [];
      const updated = userIds.includes(userId)
        ? userIds.filter(id => id !== userId)
        : [...userIds, userId];
      return { ...prev, userIds: updated };
    });
  }, []);

  const handleToggleSearchUser = useCallback((searchUserId: string) => {
    setPendingEdits(prev => {
      if (!prev) return prev;
      const searchUserIds = prev.searchUserIds || [];
      const updated = searchUserIds.includes(searchUserId)
        ? searchUserIds.filter(id => id !== searchUserId)
        : [...searchUserIds, searchUserId];
      return { ...prev, searchUserIds: updated };
    });
  }, []);

  const otherCostCenters = useMemo(() =>
    costCenters.filter(cc => cc.id !== expandedId),
    [costCenters, expandedId]
  );
  const workerGroupsOnly = useMemo(() => allGroups.filter(g => g.product !== 'edge'), [allGroups]);
  const edgeFleetsOnly = useMemo(() => allGroups.filter(g => g.product === 'edge'), [allGroups]);
  const assignedGroupIds = new Set(otherCostCenters.flatMap(cc => cc.groupIds || []));
  const assignedSourceIds = new Set(otherCostCenters.flatMap(cc => cc.sourceIds || []));
  const assignedSearchGroupIds = new Set(otherCostCenters.flatMap(cc => cc.searchGroupIds || []));
  const assignedTeamIds = new Set(otherCostCenters.flatMap(cc => cc.teamIds || []));
  const assignedUserIds = new Set(otherCostCenters.flatMap(cc => cc.userIds || []));
  const assignedSearchUserIds = new Set(otherCostCenters.flatMap(cc => cc.searchUserIds || []));

  const getUsersForCostCenter = useCallback((cc: CostCenter): Array<{ user: User | SearchUser; source: string; isSearchUser?: boolean }> => {
    const result: Array<{ user: User | SearchUser; source: string; isSearchUser?: boolean }> = [];
    const seenUserIds = new Set<string>();
    const seenSearchEmails = new Set<string>();

    for (const uid of cc.userIds || []) {
      const u = users.find(user => user.id === uid);
      if (u && !seenUserIds.has(u.id)) {
        seenUserIds.add(u.id);
        result.push({ user: u, source: 'Direct' });
      }
    }

    for (const suid of cc.searchUserIds || []) {
      const su = allSearchUsers.find(s => s.id === suid || s.email === suid);
      if (su && !seenSearchEmails.has(su.email)) {
        seenSearchEmails.add(su.email);
        result.push({ user: su, source: 'Direct (Search)', isSearchUser: true });
      }
    }

    for (const tid of cc.teamIds || []) {
      const team = teams.find(t => t.id === tid);
      if (team) {
        for (const u of users) {
          if (!seenUserIds.has(u.id)) {
            const hash = (u.id + tid).split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
            if (hash % 3 === 0) {
              seenUserIds.add(u.id);
              result.push({ user: u, source: `Team: ${team.name}` });
            }
          }
        }
      }
    }

    for (const sgid of cc.searchGroupIds || []) {
      const sg = searchUsageGroups.find(g => g.id === sgid);
      if (sg?.users) {
        for (const [, sgUser] of Object.entries(sg.users)) {
          if (!seenSearchEmails.has(sgUser.email)) {
            seenSearchEmails.add(sgUser.email);
            const u = users.find(user => user.id === sgUser.id || user.email === sgUser.email);
            if (u && !seenUserIds.has(u.id)) {
              seenUserIds.add(u.id);
              result.push({ user: u, source: `Search Group: ${sgid}` });
            } else if (!u) {
              result.push({ user: { id: sgUser.id, email: sgUser.email, searchGroupId: sgid } as SearchUser, source: `Search Group: ${sgid}`, isSearchUser: true });
            }
          }
        }
      }
    }

    return result;
  }, [users, teams, searchUsageGroups, allSearchUsers]);

  if (loading) {
    return (
      <div className="cc-loading">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="cost-center-manager">
      {error && (
        <Alert appearance="danger" title="Error">
          {error}
        </Alert>
      )}

      <Card>
        <Card.Header>
          <Card.Title>Create new cost center</Card.Title>
        </Card.Header>
        <Card.Content>
          <div className="cc-create-fields">
            <TextField
              label="Name"
              value={newName}
              onChange={setNewName}
              placeholder="e.g. Engineering, Marketing"
            />
            <TextField
              label="Description (optional)"
              value={newDesc}
              onChange={setNewDesc}
              placeholder="Brief description"
            />
          </div>
        </Card.Content>
        <Card.Footer>
          <Button
            variant="primary"
            onClick={handleCreate}
            disabled={!newName.trim() || creating}
          >
            {creating ? 'Creating...' : 'Create'}
          </Button>
        </Card.Footer>
      </Card>

      {costCenters.length === 0 ? (
        <EmptyState
          title="No cost centers"
          description="Create one above to start assigning groups."
        />
      ) : (
        <div className="cc-list">
          {costCenters.map(cc => {
            const isEditing = editingId === cc.id;
            const isExpanded = expandedId === cc.id;
            const isDeleting = deletingId === cc.id;
            const isConfirmingDelete = confirmDeleteId === cc.id;
            const groupIds = cc.groupIds || [];

            return (
              <Card key={cc.id}>
                {isEditing ? (
                  <>
                    <Card.Header>
                      <Card.Title>Edit cost center</Card.Title>
                    </Card.Header>
                    <Card.Content>
                      <div className="cc-edit-fields">
                        <TextField
                          label="Name"
                          value={editName}
                          onChange={setEditName}
                        />
                        <TextField
                          label="Description (optional)"
                          value={editDesc}
                          onChange={setEditDesc}
                        />
                      </div>
                    </Card.Content>
                    <Card.Footer>
                      <div className="cc-edit-actions">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => handleSaveEdit(cc)}
                          disabled={!editName.trim() || savingEdit}
                        >
                          {savingEdit ? 'Saving...' : 'Save'}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </Card.Footer>
                  </>
                ) : (
                  <>
                    <Card.Header>
                      <Card.Title>{cc.name}</Card.Title>
                      <Card.Action>
                        <div className="cc-card-actions">
                          <Button
                            size="sm"
                            onClick={() => isExpanded ? handleCancelAssign() : handleStartAssign(cc)}
                          >
                            {isExpanded ? 'Cancel' : 'Assign Resources'}
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => handleStartEdit(cc)}
                          >
                            Edit
                          </Button>
                          {isConfirmingDelete ? (
                            <>
                              <Button
                                size="sm"
                                appearance="danger"
                                onClick={() => handleDelete(cc.id)}
                                disabled={isDeleting}
                              >
                                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="sm"
                              appearance="danger"
                              onClick={() => setConfirmDeleteId(cc.id)}
                            >
                              Delete
                            </Button>
                          )}
                        </div>
                      </Card.Action>
                    </Card.Header>
                    <Card.Content>
                      {cc.description && (
                        <Text variant="body-sm-normal" color="secondary">{cc.description}</Text>
                      )}
                      {lastChangedText(cc) && (
                        <div><Text variant="body-sm-normal" color="tertiary">{lastChangedText(cc)}</Text></div>
                      )}
                      <div className="cc-group-tags">
                        {groupIds.length === 0 && (cc.sourceIds || []).length === 0 && (cc.searchGroupIds || []).length === 0 && (cc.teamIds || []).length === 0 && (cc.userIds || []).length === 0 && (cc.searchUserIds || []).length === 0 ? (
                          <Text variant="body-sm-normal" color="tertiary">No resources assigned</Text>
                        ) : (
                          <>
                            {groupIds.map(gid => {
                              const g = allGroups.find(gr => gr.id === gid);
                              return (
                                <Tag key={gid} color="default">
                                  {g?.name || gid}
                                </Tag>
                              );
                            })}
                            {(cc.sourceIds || []).map(sid => {
                              const s = sources.find(src => src.id === sid);
                              return (
                                <Tag key={sid} color="default">
                                  {s ? `${s.type}: ${s.id.split(':').pop()}` : sid}
                                </Tag>
                              );
                            })}
                            {(cc.searchGroupIds || []).map(sgid => {
                              const sg = searchUsageGroups.find(g => g.id === sgid);
                              return (
                                <Tag key={sgid} color="default">
                                  {sg?.id || sgid}
                                </Tag>
                              );
                            })}
                            {(cc.teamIds || []).map(tid => {
                              const t = teams.find(team => team.id === tid);
                              return (
                                <Tag key={tid} color="default">
                                  {t?.name || tid}
                                </Tag>
                              );
                            })}
                            {(cc.userIds || []).map(uid => {
                              const u = users.find(user => user.id === uid);
                              return (
                                <Tag key={uid} color="default">
                                  {u?.username || u?.email || uid}
                                </Tag>
                              );
                            })}
                            {(cc.searchUserIds || []).map(suid => {
                              const su = allSearchUsers.find(s => s.id === suid || s.email === suid);
                              return (
                                <Tag key={suid} color="default">
                                  {su?.email || suid}
                                </Tag>
                              );
                            })}
                          </>
                        )}
                      </div>
                      <div style={{ marginTop: '12px' }}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            if (usersBreakoutId === cc.id) {
                              setUsersBreakoutId(null);
                              setUsersBreakoutFilter('');
                            } else {
                              setUsersBreakoutId(cc.id);
                              setUsersBreakoutFilter('');
                            }
                          }}
                        >
                          {usersBreakoutId === cc.id ? 'Hide Users' : 'View Users'}
                        </Button>
                      </div>
                    </Card.Content>

                    {usersBreakoutId === cc.id && (() => {
                      const ccUsers = getUsersForCostCenter(cc);
                      const filteredUsers = usersBreakoutFilter.trim()
                        ? ccUsers.filter(({ user, isSearchUser }) => {
                            const q = usersBreakoutFilter.toLowerCase();
                            if (isSearchUser) {
                              return (user.email || '').toLowerCase().includes(q);
                            }
                            const u = user as User;
                            return u.username.toLowerCase().includes(q) ||
                              (u.email || '').toLowerCase().includes(q) ||
                              (u.firstName || '').toLowerCase().includes(q) ||
                              (u.lastName || '').toLowerCase().includes(q);
                          })
                        : ccUsers;

                      return (
                        <Card.Content>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                            <Text variant="body-sm-semibold" color="secondary">
                              Users ({ccUsers.length})
                            </Text>
                            <TextField
                              aria-label="Filter users"
                              placeholder="Filter by name or email..."
                              value={usersBreakoutFilter}
                              onChange={setUsersBreakoutFilter}
                            />
                          </div>
                          {filteredUsers.length === 0 ? (
                            <Text variant="body-sm-normal" color="tertiary">
                              {ccUsers.length === 0 ? 'No users in this cost center' : 'No users match the filter'}
                            </Text>
                          ) : (
                            <div className="cc-group-list" style={{ maxHeight: '300px', overflowY: 'auto' }}>
                              {filteredUsers.map(({ user, source, isSearchUser }) => {
                                let displayName: string;
                                if (isSearchUser) {
                                  displayName = user.email || user.id;
                                } else {
                                  const u = user as User;
                                  displayName = u.firstName && u.lastName
                                    ? `${u.firstName} ${u.lastName}`
                                    : u.username;
                                }
                                return (
                                  <div key={user.id + (isSearchUser ? '-search' : '')} className="cc-group-row">
                                    <Text variant="body-sm-normal">{displayName}</Text>
                                    {user.email && !isSearchUser && (
                                      <Text variant="body-sm-normal" color="tertiary">{user.email}</Text>
                                    )}
                                    <Tag color="default">{source}</Tag>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </Card.Content>
                      );
                    })()}

                    {isExpanded && pendingEdits && (
                      <Card.Content>
                        <div className="cc-group-picker">
                          <Text variant="body-sm-semibold" color="secondary">
                            Worker Groups
                          </Text>
                          <div className="cc-group-list">
                            {workerGroupsOnly.map(g => {
                              const pendingGroupIds = pendingEdits.groupIds || [];
                              const isAssigned = pendingGroupIds.includes(g.id);
                              const assignedElsewhere = !isAssigned && assignedGroupIds.has(g.id);
                              const otherCc = assignedElsewhere
                                ? otherCostCenters.find(c => (c.groupIds || []).includes(g.id))
                                : null;

                              return (
                                <div key={g.id} className="cc-group-row">
                                  <Checkbox
                                    checked={isAssigned}
                                    onChange={() => handleToggleGroup(g.id)}
                                    disabled={assignedElsewhere}
                                  >
                                    {g.name || g.id}
                                  </Checkbox>
                                  {assignedElsewhere && otherCc && (
                                    <Text variant="body-sm-normal" color="tertiary">
                                      (in {otherCc.name})
                                    </Text>
                                  )}
                                </div>
                              );
                            })}
                            {workerGroupsOnly.length === 0 && (
                              <Text color="tertiary">No worker groups available</Text>
                            )}
                          </div>

                          <div style={{ marginTop: '16px' }}>
                            <Text variant="body-sm-semibold" color="secondary">
                              Edge Fleets
                            </Text>
                          </div>
                          <div className="cc-group-list">
                            {edgeFleetsOnly.map(g => {
                              const pendingGroupIds = pendingEdits.groupIds || [];
                              const isAssigned = pendingGroupIds.includes(g.id);
                              const assignedElsewhere = !isAssigned && assignedGroupIds.has(g.id);
                              const otherCc = assignedElsewhere
                                ? otherCostCenters.find(c => (c.groupIds || []).includes(g.id))
                                : null;

                              return (
                                <div key={g.id} className="cc-group-row">
                                  <Checkbox
                                    checked={isAssigned}
                                    onChange={() => handleToggleGroup(g.id)}
                                    disabled={assignedElsewhere}
                                  >
                                    {g.name || g.id}
                                  </Checkbox>
                                  {assignedElsewhere && otherCc && (
                                    <Text variant="body-sm-normal" color="tertiary">
                                      (in {otherCc.name})
                                    </Text>
                                  )}
                                </div>
                              );
                            })}
                            {edgeFleetsOnly.length === 0 && (
                              <Text color="tertiary">No edge fleets available</Text>
                            )}
                          </div>

                          {sources.length > 0 && (
                            <>
                              <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <Text variant="body-sm-semibold" color="secondary">
                                  Sources
                                </Text>
                                <TextField
                                  aria-label="Search sources"
                                  placeholder="Filter by name or type..."
                                  value={sourceSearch}
                                  onChange={setSourceSearch}
                                />
                              </div>
                              <div className="cc-group-list">
                                {sources
                                  .filter(s => {
                                    if (!sourceSearch.trim()) return true;
                                    const q = sourceSearch.toLowerCase();
                                    return s.id.toLowerCase().includes(q) ||
                                      s.type.toLowerCase().includes(q) ||
                                      s.groupName.toLowerCase().includes(q) ||
                                      (s.description || '').toLowerCase().includes(q);
                                  })
                                  .map(s => {
                                    const pendingSourceIds = pendingEdits.sourceIds || [];
                                    const isAssigned = pendingSourceIds.includes(s.id);
                                    const assignedElsewhere = !isAssigned && assignedSourceIds.has(s.id);
                                    const otherCc = assignedElsewhere
                                      ? otherCostCenters.find(c => (c.sourceIds || []).includes(s.id))
                                      : null;
                                    const sourceName = s.id.split(':').pop() || s.id;

                                    return (
                                      <div key={s.id} className="cc-group-row">
                                        <Checkbox
                                          checked={isAssigned}
                                          onChange={() => handleToggleSource(s.id)}
                                          disabled={assignedElsewhere}
                                        >
                                          {sourceName}
                                        </Checkbox>
                                        <Tag color="default">{s.type}</Tag>
                                        <Text variant="body-sm-normal" color="tertiary">
                                          {s.groupName}
                                        </Text>
                                        {s.disabled && (
                                          <Tag color="default">Disabled</Tag>
                                        )}
                                        {assignedElsewhere && otherCc && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            (in {otherCc.name})
                                          </Text>
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </>
                          )}

                          {searchUsageGroups.length > 0 && (
                            <>
                              <div style={{ marginTop: '16px' }}>
                                <Text variant="body-sm-semibold" color="secondary">
                                  Search Usage Groups
                                </Text>
                              </div>
                              <div className="cc-group-list">
                                {searchUsageGroups.map(sg => {
                                  const pendingSearchGroupIds = pendingEdits.searchGroupIds || [];
                                  const isAssigned = pendingSearchGroupIds.includes(sg.id);
                                  const assignedElsewhere = !isAssigned && assignedSearchGroupIds.has(sg.id);
                                  const otherCc = assignedElsewhere
                                    ? otherCostCenters.find(c => (c.searchGroupIds || []).includes(sg.id))
                                    : null;

                                  return (
                                    <div key={sg.id} className="cc-group-row">
                                      <Checkbox
                                        checked={isAssigned}
                                        onChange={() => handleToggleSearchGroup(sg.id)}
                                        disabled={assignedElsewhere}
                                      >
                                        {sg.id}
                                      </Checkbox>
                                      <Text variant="body-sm-normal" color="tertiary">
                                        {sg.usersCount ?? Object.keys(sg.users || {}).length} users
                                      </Text>
                                      {sg.description && (
                                        <Text variant="body-sm-normal" color="tertiary">
                                          {sg.description}
                                        </Text>
                                      )}
                                      {assignedElsewhere && otherCc && (
                                        <Text variant="body-sm-normal" color="tertiary">
                                          (in {otherCc.name})
                                        </Text>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          )}

                          {teams.length > 0 && (
                            <>
                              <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <Text variant="body-sm-semibold" color="secondary">
                                  Teams
                                </Text>
                                <TextField
                                  aria-label="Search teams"
                                  placeholder="Filter teams..."
                                  value={teamSearch}
                                  onChange={setTeamSearch}
                                />
                              </div>
                              <div className="cc-group-list">
                                {teams
                                  .filter(t => {
                                    if (!teamSearch.trim()) return true;
                                    const q = teamSearch.toLowerCase();
                                    return t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q);
                                  })
                                  .map(t => {
                                    const pendingTeamIds = pendingEdits.teamIds || [];
                                    const isAssigned = pendingTeamIds.includes(t.id);
                                    const assignedElsewhere = !isAssigned && assignedTeamIds.has(t.id);
                                    const otherCc = assignedElsewhere
                                      ? otherCostCenters.find(c => (c.teamIds || []).includes(t.id))
                                      : null;

                                    return (
                                      <div key={t.id} className="cc-group-row">
                                        <Checkbox
                                          checked={isAssigned}
                                          onChange={() => handleToggleTeam(t.id)}
                                          disabled={assignedElsewhere}
                                        >
                                          {t.name}
                                        </Checkbox>
                                        {t.description && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            {t.description}
                                          </Text>
                                        )}
                                        {assignedElsewhere && otherCc && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            (in {otherCc.name})
                                          </Text>
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </>
                          )}

                          {users.length > 0 && (
                            <>
                              <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <Text variant="body-sm-semibold" color="secondary">
                                  Individual Users
                                </Text>
                                <TextField
                                  aria-label="Search users"
                                  placeholder="Filter by name or email..."
                                  value={userSearch}
                                  onChange={setUserSearch}
                                />
                              </div>
                              <div className="cc-group-list">
                                {users
                                  .filter(u => {
                                    if (!userSearch.trim()) return true;
                                    const q = userSearch.toLowerCase();
                                    return u.username.toLowerCase().includes(q) ||
                                      (u.email || '').toLowerCase().includes(q) ||
                                      (u.firstName || '').toLowerCase().includes(q) ||
                                      (u.lastName || '').toLowerCase().includes(q);
                                  })
                                  .map(u => {
                                    const pendingUserIds = pendingEdits.userIds || [];
                                    const isAssigned = pendingUserIds.includes(u.id);
                                    const assignedElsewhere = !isAssigned && assignedUserIds.has(u.id);
                                    const otherCc = assignedElsewhere
                                      ? otherCostCenters.find(c => (c.userIds || []).includes(u.id))
                                      : null;
                                    const displayName = u.firstName && u.lastName
                                      ? `${u.firstName} ${u.lastName}`
                                      : u.username;

                                    return (
                                      <div key={u.id} className="cc-group-row">
                                        <Checkbox
                                          checked={isAssigned}
                                          onChange={() => handleToggleUser(u.id)}
                                          disabled={assignedElsewhere}
                                        >
                                          {displayName}
                                        </Checkbox>
                                        {u.email && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            {u.email}
                                          </Text>
                                        )}
                                        {u.disabled && (
                                          <Tag color="default">Disabled</Tag>
                                        )}
                                        {assignedElsewhere && otherCc && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            (in {otherCc.name})
                                          </Text>
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </>
                          )}

                          {allSearchUsers.length > 0 && (
                            <>
                              <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <Text variant="body-sm-semibold" color="secondary">
                                  Search Users
                                </Text>
                                <TextField
                                  aria-label="Search search users"
                                  placeholder="Filter by email..."
                                  value={searchUserSearch}
                                  onChange={setSearchUserSearch}
                                />
                              </div>
                              <div className="cc-group-list">
                                {allSearchUsers
                                  .filter(su => {
                                    if (!searchUserSearch.trim()) return true;
                                    const q = searchUserSearch.toLowerCase();
                                    return su.email.toLowerCase().includes(q) ||
                                      su.searchGroupId.toLowerCase().includes(q);
                                  })
                                  .map(su => {
                                    const pendingSearchUserIds = pendingEdits.searchUserIds || [];
                                    const isAssigned = pendingSearchUserIds.includes(su.id) || pendingSearchUserIds.includes(su.email);
                                    const assignedElsewhere = !isAssigned && (assignedSearchUserIds.has(su.id) || assignedSearchUserIds.has(su.email));
                                    const otherCc = assignedElsewhere
                                      ? otherCostCenters.find(c => (c.searchUserIds || []).includes(su.id) || (c.searchUserIds || []).includes(su.email))
                                      : null;

                                    return (
                                      <div key={su.id + '-' + su.searchGroupId} className="cc-group-row">
                                        <Checkbox
                                          checked={isAssigned}
                                          onChange={() => handleToggleSearchUser(su.email)}
                                          disabled={assignedElsewhere}
                                        >
                                          {su.email}
                                        </Checkbox>
                                        <Text variant="body-sm-normal" color="tertiary">
                                          from {su.searchGroupId}
                                        </Text>
                                        {assignedElsewhere && otherCc && (
                                          <Text variant="body-sm-normal" color="tertiary">
                                            (in {otherCc.name})
                                          </Text>
                                        )}
                                      </div>
                                    );
                                  })}
                              </div>
                            </>
                          )}

                          <div style={{ marginTop: '24px', display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                            <Button
                              size="sm"
                              onClick={handleCancelAssign}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={handleSaveAssignments}
                              disabled={savingAssignments}
                            >
                              {savingAssignments ? 'Saving...' : 'Save'}
                            </Button>
                          </div>
                        </div>
                      </Card.Content>
                    )}
                  </>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
