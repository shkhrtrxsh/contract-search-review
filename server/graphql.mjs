import { createHash, timingSafeEqual } from 'node:crypto';
import { buildSchema, GraphQLError } from 'graphql';
import { SearchError } from './opensearch.mjs';

const keyHash = key => createHash('sha256').update(key).digest();
const error = (message, code) => new GraphQLError(message, { extensions: { code } });

export const schema = buildSchema(`
  enum ContractType { NDA MSA DPA }
  enum ReviewStatus { PENDING APPROVED NEEDS_CHANGES }
  input SearchInput { keyword: String, type: ContractType, status: ReviewStatus }
  type Contract {
    id: ID!, title: String!, counterparty: String!, type: ContractType!, status: ReviewStatus!, body: String!
  }
  type SearchResult { total: Int!, contracts: [Contract!]! }
  type Query { searchContracts(input: SearchInput): SearchResult! }
  type Mutation { updateReviewStatus(id: ID!, status: ReviewStatus!): Contract! }
`);

export function createResolvers(store, reviewerKey) {
  const expected = reviewerKey ? keyHash(reviewerKey) : null;
  return {
    async searchContracts({ input }) {
      if (input?.keyword?.length > 120) {
        throw error('Search terms must be 120 characters or fewer.', 'BAD_USER_INPUT');
      }
      try {
        return await store.search(input ?? undefined);
      } catch {
        throw error('Search unavailable. Check that OpenSearch is running and the demo is seeded.', 'SEARCH_UNAVAILABLE');
      }
    },
    async updateReviewStatus({ id, status }, { suppliedKey }) {
      if (!expected || typeof suppliedKey !== 'string' || !timingSafeEqual(expected, keyHash(suppliedKey))) {
        throw error('A valid demo reviewer key is required to change review status.', 'FORBIDDEN');
      }
      if (!/^AGR-[0-9]{3}$/.test(id)) throw error('Invalid agreement ID.', 'BAD_USER_INPUT');
      try {
        return await store.updateStatus(id, status);
      } catch (cause) {
        if (cause instanceof SearchError && cause.cause?.type === 'document_missing_exception') {
          throw error('Agreement not found.', 'NOT_FOUND');
        }
        throw error('Review could not be saved. Check that OpenSearch is running.', 'SEARCH_UNAVAILABLE');
      }
    },
  };
}
