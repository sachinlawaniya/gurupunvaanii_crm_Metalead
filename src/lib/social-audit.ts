import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface PageInfoResponse {
  id: string;
  name?: string;
  fan_count?: number;
  followers_count?: number;
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
    followers_count?: number;
    follows_count?: number;
    media_count?: number;
  };
}

interface FbPublishedPost {
  id: string;
  message?: string;
  created_time: string;
  permalink_url?: string;
  full_picture?: string;
  shares?: { count?: number };
  likes?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
  attachments?: {
    data?: Array<{
      media_type?: string;
      type?: string;
    }>;
  };
}

interface IgMediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  permalink?: string;
  thumbnail_url?: string;
  media_url?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}

interface GraphInsightMetric {
  name: string;
  values?: Array<{ value?: number | Record<string, number> }>;
}

function sumMetricValues(metrics: GraphInsightMetric[], name: string): number {
  const m = metrics.find((x) => x.name === name);
  if (!m?.values) return 0;
  let total = 0;
  for (const v of m.values) {
    if (typeof v.value === "number") total += v.value;
  }
  return total;
}

function firstMetricValue(metrics: GraphInsightMetric[], name: string): number {
  const m = metrics.find((x) => x.name === name);
  const val = m?.values?.[0]?.value;
  return typeof val === "number" ? val : 0;
}

function classifyFbMediaType(post: FbPublishedPost): string {
  const att = post.attachments?.data?.[0];
  const mt = (att?.media_type ?? att?.type ?? "").toLowerCase();
  if (mt.includes("video")) return "VIDEO";
  if (mt.includes("album")) return "CAROUSEL";
  if (mt.includes("photo") || post.full_picture) return "IMAGE";
  if (mt.includes("link") || mt.includes("share")) return "LINK";
  return "TEXT";
}

function classifyIgMediaType(item: IgMediaItem): string {
  const prod = (item.media_product_type ?? "").toUpperCase();
  const mt = (item.media_type ?? "").toUpperCase();
  if (prod === "REELS") return "REEL";
  if (mt === "CAROUSEL_ALBUM") return "CAROUSEL";
  if (mt === "VIDEO") return "VIDEO";
  return "IMAGE";
}

function computeEngRate(engagements: number, reach: number, impressions: number, followers: number): number {
  const denom = reach > 0 ? reach : impressions > 0 ? impressions : followers;
  if (!denom || denom <= 0) return 0;
  return Math.round((engagements / denom) * 10000) / 100;
}

export async function syncSocialMediaAudit(options?: { connectionId?: string | null }) {
  const sessionConnectionId =
    options?.connectionId !== undefined
      ? options.connectionId
      : await getSessionConnectionId();

  const { token: userToken, connectionId } = await getActiveMetaUserToken(sessionConnectionId);

  const dbPages = await prisma.metaPage.findMany({
    where: connectionId ? { connectionId } : undefined,
    orderBy: { updatedAt: "desc" },
  });

  // Fallback to /me/accounts if meta_pages empty
  const pageTargets: Array<{ pageId: string; token: string; pageName?: string | null }> = [];
  if (dbPages.length > 0) {
    for (const p of dbPages) {
      pageTargets.push({
        pageId: p.pageId,
        token: p.encryptedPageToken ? decryptToken(p.encryptedPageToken) : userToken,
        pageName: p.pageName,
      });
    }
  } else {
    const accRes = await metaGraphFetch<{
      data?: Array<{ id: string; name?: string; access_token?: string }>;
    }>("/me/accounts", {
      accessToken: userToken,
      params: { fields: "id,name,access_token", limit: 25 },
      endpointLabel: "/me/accounts",
    });
    for (const p of accRes.data ?? []) {
      pageTargets.push({
        pageId: p.id,
        token: p.access_token ?? userToken,
        pageName: p.name ?? null,
      });
    }
  }

  let fbPostsSynced = 0;
  let igPostsSynced = 0;
  let igAccountsSynced = 0;
  const warnings: string[] = [];

  for (const target of pageTargets) {
    try {
      const pageInfo = await metaGraphFetch<PageInfoResponse>(`/${target.pageId}`, {
        accessToken: target.token,
        params: {
          fields:
            "id,name,fan_count,followers_count,instagram_business_account{id,username,name,followers_count,follows_count,media_count}",
        },
        endpointLabel: "/{page_id}?social",
      });

      const pageName = pageInfo.name?.trim() || target.pageName || target.pageId;
      const fbFollowers = pageInfo.followers_count ?? pageInfo.fan_count ?? 0;

      // Page 28-day organic insights (requires read_insights)
      let pageReach28d = 0;
      let pageImpressions28d = 0;
      let pageEngagements28d = 0;
      try {
        const pageIns = await metaGraphFetch<{ data?: GraphInsightMetric[] }>(
          `/${target.pageId}/insights`,
          {
            accessToken: target.token,
            params: {
              metric: "page_impressions_unique,page_post_engagements",
              period: "days_28",
            },
            endpointLabel: "/{page_id}/insights",
          }
        );
        const mList = pageIns.data ?? [];
        pageReach28d = firstMetricValue(mList, "page_impressions_unique");
        pageEngagements28d = firstMetricValue(mList, "page_post_engagements");
      } catch (err) {
        warnings.push(
          `FB Page insights (${pageName}): ${err instanceof Error ? err.message : "Needs read_insights permission"}`
        );
      }

      // Facebook published posts (requires pages_read_engagement + pages_read_user_content)
      let fbPostsCount = 0;
      try {
        const postsRes = await metaGraphFetch<{ data?: FbPublishedPost[] }>(
          `/${target.pageId}/published_posts`,
          {
            accessToken: target.token,
            params: {
              fields:
                "id,message,created_time,permalink_url,full_picture,shares,likes.summary(true),comments.summary(true),attachments{media_type,type}",
              limit: 40,
            },
            endpointLabel: "/{page_id}/published_posts",
          }
        );

        const fbPosts = postsRes.data ?? [];
        fbPostsCount = fbPosts.length;

        for (const post of fbPosts) {
          const likes = post.likes?.summary?.total_count ?? 0;
          const comments = post.comments?.summary?.total_count ?? 0;
          const shares = post.shares?.count ?? 0;
          let reach = 0;
          let impressions = 0;

          try {
            const pIns = await metaGraphFetch<{ data?: GraphInsightMetric[] }>(
              `/${post.id}/insights`,
              {
                accessToken: target.token,
                params: { metric: "post_impressions_unique,post_impressions" },
                endpointLabel: "/{post_id}/insights",
              }
            );
            reach = firstMetricValue(pIns.data ?? [], "post_impressions_unique");
            impressions = firstMetricValue(pIns.data ?? [], "post_impressions");
          } catch {
            // Optional per-post insight fallback when read_insights is unavailable
          }

          const engagements = likes + comments + shares;
          const engRate = computeEngRate(engagements, reach, impressions, fbFollowers);

          await prisma.socialPostInsight.upsert({
            where: { postId: post.id },
            create: {
              platform: "FACEBOOK",
              accountId: target.pageId,
              accountName: pageName,
              postId: post.id,
              mediaType: classifyFbMediaType(post),
              caption: post.message?.slice(0, 1000) ?? null,
              permalinkUrl: post.permalink_url ?? null,
              thumbnailUrl: post.full_picture ?? null,
              publishedAt: new Date(post.created_time),
              likesCount: likes,
              commentsCount: comments,
              sharesCount: shares,
              savesCount: 0,
              reach,
              impressions,
              playsCount: 0,
              engagements,
              engagementRatePct: engRate,
              syncedAt: new Date(),
            },
            update: {
              accountName: pageName,
              mediaType: classifyFbMediaType(post),
              caption: post.message?.slice(0, 1000) ?? null,
              permalinkUrl: post.permalink_url ?? null,
              thumbnailUrl: post.full_picture ?? null,
              likesCount: likes,
              commentsCount: comments,
              sharesCount: shares,
              reach,
              impressions,
              engagements,
              engagementRatePct: engRate,
              syncedAt: new Date(),
            },
          });
          fbPostsSynced += 1;
        }
      } catch (err) {
        warnings.push(
          `FB Posts (${pageName}): ${err instanceof Error ? err.message : "Needs pages_read_user_content & pages_read_engagement"}`
        );
      }

      await prisma.socialAccountSnapshot.upsert({
        where: {
          platform_accountId: {
            platform: "FACEBOOK",
            accountId: target.pageId,
          },
        },
        create: {
          platform: "FACEBOOK",
          accountId: target.pageId,
          accountName: pageName,
          followersCount: fbFollowers,
          mediaCount: fbPostsCount,
          pageReach28d,
          pageImpressions28d,
          pageEngagements28d,
          syncedAt: new Date(),
        },
        update: {
          accountName: pageName,
          followersCount: fbFollowers,
          ...(fbPostsCount > 0 ? { mediaCount: fbPostsCount } : {}),
          pageReach28d,
          pageImpressions28d,
          pageEngagements28d,
          syncedAt: new Date(),
        },
      });

      // Linked Instagram Business Account Audit
      const ig = pageInfo.instagram_business_account;
      if (ig?.id) {
        igAccountsSynced += 1;
        const igName = ig.name || ig.username || "Instagram Business";
        const igFollowers = ig.followers_count ?? 0;

        let igReach28d = 0;
        let igProfileViews28d = 0;
        let igWebsiteClicks28d = 0;
        try {
          const untilSec = Math.floor(Date.now() / 1000);
          const sinceSec = untilSec - 28 * 86_400;
          const igIns = await metaGraphFetch<{ data?: GraphInsightMetric[] }>(
            `/${ig.id}/insights`,
            {
              accessToken: target.token,
              params: {
                metric: "reach,profile_views,website_clicks",
                period: "day",
                since: sinceSec,
                until: untilSec,
              },
              endpointLabel: "/{ig_id}/insights",
            }
          );
          const list = igIns.data ?? [];
          igReach28d = sumMetricValues(list, "reach");
          igProfileViews28d = sumMetricValues(list, "profile_views");
          igWebsiteClicks28d = sumMetricValues(list, "website_clicks");
        } catch (err) {
          warnings.push(
            `IG Account insights (@${ig.username ?? ig.id}): ${err instanceof Error ? err.message : "Needs instagram_manage_insights"}`
          );
        }

        try {
          const igMedia = await metaGraphFetch<{ data?: IgMediaItem[] }>(`/${ig.id}/media`, {
            accessToken: userToken,
            params: {
              fields:
                "id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count",
              limit: 40,
            },
            endpointLabel: "/{ig_id}/media",
          });

          for (const item of igMedia.data ?? []) {
            const mediaType = classifyIgMediaType(item);
            const likes = item.like_count ?? 0;
            const comments = item.comments_count ?? 0;
            let reach = 0;
            let impressions = 0;
            let saves = 0;
            let shares = 0;
            let plays = 0;

            try {
              const metricList =
                mediaType === "REEL"
                  ? "reach,plays,saved,shares"
                  : "reach,impressions,saved,shares";
              const mIns = await metaGraphFetch<{ data?: GraphInsightMetric[] }>(
                `/${item.id}/insights`,
                {
                  accessToken: userToken,
                  params: { metric: metricList },
                  endpointLabel: "/{ig_media_id}/insights",
                }
              );
              const metrics = mIns.data ?? [];
              reach = firstMetricValue(metrics, "reach");
              impressions = firstMetricValue(metrics, "impressions");
              saves = firstMetricValue(metrics, "saved");
              shares = firstMetricValue(metrics, "shares");
              plays = firstMetricValue(metrics, "plays");
            } catch {
              // Some media metrics aren't supported on older media items
            }

            const engagements = likes + comments + shares + saves;
            const engRate = computeEngRate(engagements, reach, impressions, igFollowers);

            await prisma.socialPostInsight.upsert({
              where: { postId: item.id },
              create: {
                platform: "INSTAGRAM",
                accountId: ig.id,
                accountName: igName,
                postId: item.id,
                mediaType,
                caption: item.caption?.slice(0, 1000) ?? null,
                permalinkUrl: item.permalink ?? null,
                thumbnailUrl: item.thumbnail_url ?? item.media_url ?? null,
                publishedAt: new Date(item.timestamp),
                likesCount: likes,
                commentsCount: comments,
                sharesCount: shares,
                savesCount: saves,
                reach,
                impressions,
                playsCount: plays,
                engagements,
                engagementRatePct: engRate,
                syncedAt: new Date(),
              },
              update: {
                accountName: igName,
                mediaType,
                caption: item.caption?.slice(0, 1000) ?? null,
                permalinkUrl: item.permalink ?? null,
                thumbnailUrl: item.thumbnail_url ?? item.media_url ?? null,
                likesCount: likes,
                commentsCount: comments,
                sharesCount: shares,
                savesCount: saves,
                reach,
                impressions,
                playsCount: plays,
                engagements,
                engagementRatePct: engRate,
                syncedAt: new Date(),
              },
            });
            igPostsSynced += 1;
          }
        } catch (err) {
          warnings.push(
            `IG Media (@${ig.username ?? ig.id}): ${err instanceof Error ? err.message : "Needs instagram_basic"}`
          );
        }

        await prisma.socialAccountSnapshot.upsert({
          where: {
            platform_accountId: {
              platform: "INSTAGRAM",
              accountId: ig.id,
            },
          },
          create: {
            platform: "INSTAGRAM",
            accountId: ig.id,
            accountName: igName,
            username: ig.username ?? null,
            followersCount: igFollowers,
            followingCount: ig.follows_count ?? 0,
            mediaCount: ig.media_count ?? 0,
            pageReach28d: igReach28d,
            profileViews28d: igProfileViews28d,
            websiteClicks28d: igWebsiteClicks28d,
            syncedAt: new Date(),
          },
          update: {
            accountName: igName,
            username: ig.username ?? null,
            followersCount: igFollowers,
            followingCount: ig.follows_count ?? 0,
            mediaCount: ig.media_count ?? 0,
            pageReach28d: igReach28d,
            profileViews28d: igProfileViews28d,
            websiteClicks28d: igWebsiteClicks28d,
            syncedAt: new Date(),
          },
        });
      }
    } catch (err) {
      warnings.push(
        `Page ${target.pageId}: ${err instanceof Error ? err.message : "Sync failed"}`
      );
    }
  }

  return {
    pagesChecked: pageTargets.length,
    igAccountsSynced,
    fbPostsSynced,
    igPostsSynced,
    warnings,
    syncedAt: new Date().toISOString(),
  };
}
