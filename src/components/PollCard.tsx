import { BarChart3, Check, Lock, Trophy } from 'lucide-react';
import type { EventId, MatrixUser, MessagePoll, RoomId, UserId } from '../types/matrix';

interface PollCardProps {
  roomId: RoomId;
  eventId: EventId;
  poll: MessagePoll;
  currentUserId: UserId;
  users: Record<UserId, MatrixUser>;
  canEnd: boolean;
  onVote: (roomId: RoomId, pollEventId: EventId, answerIds: string[]) => void;
  onEnd: (roomId: RoomId, pollEventId: EventId) => void;
}

export function PollCard({
  roomId,
  eventId,
  poll,
  currentUserId,
  users,
  canEnd,
  onVote,
  onEnd,
}: PollCardProps) {
  const mySelections = poll.answers
    .filter((a) => a.voters.includes(currentUserId))
    .map((a) => a.id);
  const hasVoted = mySelections.length > 0;
  const showResults = poll.ended || (poll.kind === 'disclosed' && hasVoted);

  const totalSelections = poll.answers.reduce((acc, a) => acc + a.voters.length, 0);
  const maxVotes = poll.answers.reduce((acc, a) => Math.max(acc, a.voters.length), 0);

  const handleToggleOption = (answerId: string) => {
    if (poll.ended) return;
    if (poll.maxSelections <= 1) {
      // Single-choice: tap again to retract, or switch choice immediately
      const next = mySelections.includes(answerId) ? [] : [answerId];
      onVote(roomId, eventId, next);
      return;
    }
    if (mySelections.includes(answerId)) {
      onVote(
        roomId,
        eventId,
        mySelections.filter((id) => id !== answerId)
      );
    } else if (mySelections.length < poll.maxSelections) {
      onVote(roomId, eventId, [...mySelections, answerId]);
    } else {
      // Replace oldest selection when at maxSelections
      onVote(roomId, eventId, [...mySelections.slice(1), answerId]);
    }
  };

  const subtitle = poll.ended
    ? 'Final Results'
    : poll.kind === 'undisclosed'
    ? 'Undisclosed Poll · results hidden until closed'
    : poll.maxSelections > 1
    ? `Open Poll · up to ${poll.maxSelections} choices`
    : 'Open Poll';

  return (
    <div className="poll-card" onClick={(e) => e.stopPropagation()}>
      <div className="poll-header">
        <div className="poll-question">{poll.question}</div>
        <div className="poll-subtitle">
          {poll.ended ? (
            <Lock size={11} />
          ) : (
            <BarChart3 size={11} />
          )}
          <span>{subtitle}</span>
        </div>
      </div>

      <div className="poll-options">
        {poll.answers.map((ans) => {
          const isMine = mySelections.includes(ans.id);
          const count = ans.voters.length;
          const pct =
            showResults && totalSelections > 0
              ? Math.round((count / totalSelections) * 100)
              : 0;
          const isWinner = poll.ended && maxVotes > 0 && count === maxVotes;
          const voterTooltip =
            showResults && count > 0
              ? ans.voters
                  .map((u) => (u === currentUserId ? 'You' : users[u]?.displayName ?? u))
                  .join(', ')
              : undefined;

          return (
            <button
              key={ans.id}
              type="button"
              className={`poll-option ${isMine ? 'mine' : ''} ${poll.ended ? 'ended' : ''} ${
                isWinner ? 'winner' : ''
              }`}
              disabled={poll.ended}
              onClick={() => handleToggleOption(ans.id)}
              title={voterTooltip}
            >
              <div className="poll-option-row">
                <span className={`poll-radio ${isMine ? 'checked' : ''} ${poll.maxSelections > 1 ? 'multi' : ''}`}>
                  {isMine && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="poll-option-text">
                  {isWinner && <Trophy size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />}
                  {ans.text}
                </span>
                {showResults && (
                  <span className="poll-option-pct">
                    {pct}%
                  </span>
                )}
              </div>

              {showResults && (
                <div className="poll-bar-track" aria-hidden="true">
                  <div
                    className={`poll-bar-fill ${isMine ? 'mine' : ''} ${isWinner ? 'winner' : ''}`}
                    style={{ width: `${Math.max(count > 0 ? 4 : 0, pct)}%` }}
                  />
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="poll-footer">
        <span className="poll-vote-count">
          {poll.kind === 'undisclosed' && !poll.ended
            ? hasVoted
              ? `Vote recorded · ${poll.totalVoters} ${poll.totalVoters === 1 ? 'voter' : 'voters'}`
              : `${poll.totalVoters} ${poll.totalVoters === 1 ? 'vote' : 'votes'}`
            : poll.totalVoters === 0
            ? 'No votes yet'
            : `${poll.totalVoters} ${poll.totalVoters === 1 ? 'vote' : 'votes'}`}
        </span>
        {!poll.ended && canEnd && (
          <button
            type="button"
            className="poll-end-btn"
            onClick={() => onEnd(roomId, eventId)}
          >
            End Poll
          </button>
        )}
      </div>
    </div>
  );
}
